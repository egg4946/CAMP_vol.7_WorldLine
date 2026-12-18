/**
 * OpenAI互換APIのクライアントを、偽の fetch で検査する（GroqにもLM Studioにも接続しない）。
 */
import { describe, expect, it, vi } from "vitest";
import { ChatHttpError, createChatBackend, type ChatRequest } from "./chat-completions";
import { REQUEST_PROFILES, type LlmEndpoint } from "./config";

const KEY = "gsk_test_secret_value";
const groq: LlmEndpoint = { provider: "groq", baseUrl: "https://api.groq.com/openai/v1", apiKey: KEY, modelId: "m" };
const gemini: LlmEndpoint = { provider: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKey: KEY, modelId: "g" };
const openai: LlmEndpoint = { provider: "openai", baseUrl: "https://api.openai.com/v1", apiKey: KEY, modelId: "o" };
const local: LlmEndpoint = { provider: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", apiKey: null, modelId: "q" };

const base = (): ChatRequest => ({
  messages: [
    { role: "system", content: "s" },
    { role: "user", content: "u" },
  ],
  temperature: 0.5,
  maxTokens: 100,
  signal: new AbortController().signal,
});

function completion(content: string, finish_reason = "stop", extra: Record<string, unknown> = {}) {
  return {
    choices: [{ message: { role: "assistant", content, ...extra }, finish_reason }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  };
}

function jsonFetch(body: unknown, init: ResponseInit = { status: 200 }) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), init));
}

/** SSE の本文を、指定した区切りのチャンクで届ける */
function sseFetch(chunks: string[]) {
  return vi.fn<typeof fetch>(async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  });
}

const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\n`;
const finish = (reason: string, usage?: object) =>
  `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }], ...(usage ? { usage } : {}) })}\n\n`;

async function drain(gen: AsyncGenerator<string, unknown>) {
  const parts: string[] = [];
  let next = await gen.next();
  while (!next.done) {
    parts.push(next.value);
    next = await gen.next();
  }
  return { text: parts.join(""), result: next.value };
}

function sentBody(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>) {
  return JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as Record<string, unknown>;
}

function sentHeaders(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>) {
  return new Headers(fetchMock.mock.calls[0][1]?.headers);
}

describe("complete", () => {
  it("本文に model・messages・response_format を入れ、/chat/completions へ送る", async () => {
    const fetchMock = jsonFetch(completion("{}"));
    const schema = { type: "object" };
    await createChatBackend(groq, fetchMock).complete({ ...base(), jsonSchema: { name: "output", schema, strict: true }, reasoningEffort: "low" });
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(sentBody(fetchMock)).toEqual({
      model: "m",
      messages: base().messages,
      temperature: 0.5,
      max_tokens: 100,
      response_format: { type: "json_schema", json_schema: { name: "output", schema, strict: true } },
      reasoning_effort: "low",
    });
    expect(fetchMock.mock.calls[0][1]?.redirect).toBe("error");
  });

  it("Authorization は APIキーがあるときだけ付く", async () => {
    const withKey = jsonFetch(completion("a"));
    await createChatBackend(groq, withKey).complete(base());
    expect(sentHeaders(withKey).get("authorization")).toBe(`Bearer ${KEY}`);

    const withoutKey = jsonFetch(completion("a"));
    await createChatBackend(local, withoutKey).complete(base());
    expect(sentHeaders(withoutKey).has("authorization")).toBe(false);
    expect(sentBody(withoutKey)).not.toHaveProperty("response_format");
    expect(sentBody(withoutKey)).not.toHaveProperty("reasoning_effort");
  });

  it("<think>…</think> を取り除き、reasoning 欄は使わない", async () => {
    const fetchMock = jsonFetch(completion('<think>考え中</think>\n{"a":1}', "stop", { reasoning: "秘密の思考" }));
    const got = await createChatBackend(groq, fetchMock).complete(base());
    expect(got.content).toBe('{"a":1}');
  });

  it("finish_reason を stop / length / other に分け、usage を返す", async () => {
    const backend = (reason: string) => createChatBackend(groq, jsonFetch(completion("x", reason)));
    expect((await backend("stop").complete(base())).finishReason).toBe("stop");
    expect((await backend("length").complete(base())).finishReason).toBe("length");
    expect((await backend("content_filter").complete(base())).finishReason).toBe("other");
    expect((await backend("stop").complete(base())).usage).toEqual({ promptTokens: 10, cachedPromptTokens: 0, completionTokens: 5 });
  });

  it("キャッシュに乗った入力トークン数（prompt_tokens_details.cached_tokens）を読む", async () => {
    const body = { ...completion("x"), usage: { prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 60 } } };
    expect((await createChatBackend(groq, jsonFetch(body)).complete(base())).usage).toEqual({ promptTokens: 100, cachedPromptTokens: 60, completionTokens: 5 });
  });

  it("HTTP 429 と retry-after → ChatHttpError(429, 7秒)", async () => {
    const fetchMock = jsonFetch({ error: { message: "Rate limit reached" } }, { status: 429, headers: { "retry-after": "7" } });
    const error = await createChatBackend(groq, fetchMock).complete(base()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ChatHttpError);
    expect(error).toMatchObject({ status: 429, retryAfterSeconds: 7, detail: "Rate limit reached" });
  });

  it("HTTP 400 の error.message が detail に入る。APIキーはどこにも出ない", async () => {
    const fetchMock = jsonFetch({ error: { message: `schema rejected (key ${KEY})` } }, { status: 400 });
    const error = (await createChatBackend(groq, fetchMock).complete(base()).catch((e: unknown) => e)) as ChatHttpError;
    expect(error.status).toBe(400);
    expect(error.retryAfterSeconds).toBeNull();
    expect(error.detail).toContain("schema rejected");
    expect(`${error.message} ${error.detail}`).not.toContain(KEY);
  });

  it("HTTP エラーの error.code を ChatHttpError に載せる（無ければ null）", async () => {
    const withCode = jsonFetch({ error: { message: "Failed to validate JSON", code: "json_validate_failed" } }, { status: 400 });
    expect(await createChatBackend(groq, withCode).complete(base()).catch((e: unknown) => e)).toMatchObject({ code: "json_validate_failed" });
    const withoutCode = jsonFetch({ error: { message: "x" } }, { status: 400 });
    expect(await createChatBackend(groq, withoutCode).complete(base()).catch((e: unknown) => e)).toMatchObject({ code: null });
  });

  it("開始タグの無い </think> より前（思考部分）を取り除く（LM Studio のテンプレートが <think> をプロンプト側で開く場合）", async () => {
    const fetchMock = jsonFetch(completion('考え中の文章\n</think>\n{"a":1}'));
    expect((await createChatBackend(local, fetchMock).complete(base())).content).toBe('{"a":1}');
  });

  it("本文の読み取り中に中断されたら、想定外の形ではなく中断（AbortError）として失敗する", async () => {
    const controller = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        controller.abort();
        c.error(new DOMException("中断", "AbortError"));
      },
    });
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(body, { status: 200, headers: { "content-type": "application/json" } }));
    const error = await createChatBackend(groq, fetchMock)
      .complete({ ...base(), signal: controller.signal })
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ name: "AbortError" });
  });

  it("エラー応答（429など）の本文を読んでいる途中に中断されたら、HTTPエラーではなく中断として失敗する", async () => {
    const controller = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        controller.abort();
        c.error(new DOMException("中断", "AbortError"));
      },
    });
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(body, { status: 429, headers: { "retry-after": "5" } }));
    const error = await createChatBackend(groq, fetchMock)
      .complete({ ...base(), signal: controller.signal })
      .catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(ChatHttpError);
    expect(error).toMatchObject({ name: "AbortError" });
  });

  it("開始タグの無い思考文に [ や { があっても、</think> の後ろの JSON を読む", async () => {
    for (const raw of ['候補[1]を検討\n</think>\n{"a":1}', '{たぶん} こうする\n</think>{"a":1}']) {
      const fetchMock = jsonFetch(completion(raw));
      expect((await createChatBackend(local, fetchMock).complete(base())).content, raw).toBe('{"a":1}');
    }
  });

  it("JSONの文字列の中にある <think>…</think> や </think> は書き換えない（取り除くのはJSONの外側の思考だけ）", async () => {
    for (const json of ['{"title":"<think>秘密</think>本文"}', '{"a":"</think>b"}', '{"a":"x","b":"<think>"}']) {
      const fetchMock = jsonFetch(completion(json));
      expect((await createChatBackend(local, fetchMock).complete(base())).content, json).toBe(json);
    }
    // 先頭の思考を取り除いたあとの本文の中身も、そのまま残す
    const fetchMock = jsonFetch(completion('<think>考え</think>\n{"title":"<think>x</think>"}'));
    expect((await createChatBackend(local, fetchMock).complete(base())).content).toBe('{"title":"<think>x</think>"}');
  });

  it("応答の形が想定外なら ChatHttpError ではない Error", async () => {
    const error = await createChatBackend(groq, jsonFetch({ nope: true })).complete(base()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ChatHttpError);
  });

  it("呼び出し側の signal をそのまま fetch に渡す", async () => {
    const fetchMock = jsonFetch(completion("a"));
    const req = base();
    await createChatBackend(groq, fetchMock).complete(req);
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(req.signal);
  });
});

describe("stream", () => {
  it("SSE の delta.content だけを順に返し、[DONE] で終わる（行がチャンクをまたいでも読む）", async () => {
    const text = delta("こんに") + delta("ちは") + finish("stop", { prompt_tokens: 3, completion_tokens: 2 }) + "data: [DONE]\n\n";
    const fetchMock = sseFetch([text.slice(0, 15), text.slice(15, 40), text.slice(40)]);
    const { text: got, result } = await drain(createChatBackend(groq, fetchMock).stream(base()));
    expect(got).toBe("こんにちは");
    expect(result).toEqual({ content: "", finishReason: "stop", usage: { promptTokens: 3, cachedPromptTokens: 0, completionTokens: 2 } });
    expect(sentBody(fetchMock).stream).toBe(true);
  });

  it("<think>…</think> がチャンクをまたいでも本文に出さない", async () => {
    const fetchMock = sseFetch([delta("<thi"), delta("nk>秘密"), delta("の思考</th"), delta("ink>本文"), finish("stop"), "data: [DONE]\n\n"]);
    const { text } = await drain(createChatBackend(groq, fetchMock).stream(base()));
    expect(text).toBe("本文");
  });

  it("finish_reason length をそのまま返す", async () => {
    const fetchMock = sseFetch([delta("途中"), finish("length"), "data: [DONE]\n\n"]);
    const { result } = await drain(createChatBackend(groq, fetchMock).stream(base()));
    expect(result).toMatchObject({ finishReason: "length" });
  });

  it("途中で error だけのフレームが届いたら、そのあと [DONE] が来ても失敗にする（コードを持つ ChatHttpError）", async () => {
    const errorFrame = `data: ${JSON.stringify({ error: { message: "upstream failure", code: "internal_error" } })}\n\n`;
    const fetchMock = sseFetch([delta("途中"), errorFrame, "data: [DONE]\n\n"]);
    const error = await drain(createChatBackend(groq, fetchMock).stream(base())).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ChatHttpError);
    expect(error).toMatchObject({ code: "internal_error" });
  });

  it("中断されたら、すでに受け取ったチャンクに残っている描写も返さない", async () => {
    const controller = new AbortController();
    // 1つのチャンクに2つのイベントが入っている
    const fetchMock = sseFetch([delta("一つ目") + delta("二つ目") + finish("stop") + "data: [DONE]\n\n"]);
    const gen = createChatBackend(groq, fetchMock).stream({ ...base(), signal: controller.signal });
    expect((await gen.next()).value).toBe("一つ目");
    controller.abort();
    const error = await gen.next().catch((e: unknown) => e);
    expect(error).toMatchObject({ name: "AbortError" });
  });

  it("読み終えたら（[DONE]・エラーのどちらでも）上流の本文を cancel して接続を解放する", async () => {
    const done = "data: [DONE]\n\n";
    const errorFrame = `data: ${JSON.stringify({ error: { message: "x" } })}\n\n`;
    for (const chunks of [
      [delta("あ"), finish("stop"), done, delta("残り")],
      [delta("あ"), errorFrame],
    ]) {
      let cancelled = false;
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          const next = chunks.shift();
          if (next === undefined) return; // 上流がまだ送り続けている想定（閉じない）
          controller.enqueue(encoder.encode(next));
        },
        cancel() {
          cancelled = true;
        },
      });
      const fetchMock = vi.fn<typeof fetch>(async () => new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } }));
      await drain(createChatBackend(groq, fetchMock).stream(base())).catch(() => {});
      expect(cancelled).toBe(true);
    }
  });

  it("finish_reason が無いまま [DONE] で終わったら失敗にする（正常な終わり方と区別する）", async () => {
    const fetchMock = sseFetch([delta("途中"), "data: [DONE]\n\n"]);
    await expect(drain(createChatBackend(groq, fetchMock).stream(base()))).rejects.toThrow("途中で切れました");
  });

  it("[DONE] も finish_reason も無いまま終わったら失敗する", async () => {
    const fetchMock = sseFetch([delta("途中")]);
    await expect(drain(createChatBackend(groq, fetchMock).stream(base()))).rejects.toThrow("途中で切れました");
  });

  it("HTTP 429 なら ChatHttpError", async () => {
    const fetchMock = jsonFetch({ error: { message: "slow down" } }, { status: 429 });
    await expect(drain(createChatBackend(groq, fetchMock).stream(base()))).rejects.toBeInstanceOf(ChatHttpError);
  });
});

describe("サービスごとの送り方", () => {
  it("groq（既定の送り方）：temperature・max_tokens を送り、store・stream_options は送らない", async () => {
    const fetchMock = sseFetch([delta("あ"), finish("stop")]);
    await drain(createChatBackend(groq, fetchMock).stream(base()));
    const body = sentBody(fetchMock);
    expect(body).toMatchObject({ temperature: 0.5, max_tokens: 100, stream: true });
    expect(body).not.toHaveProperty("stream_options");
    expect(body).not.toHaveProperty("store");
    expect(body).not.toHaveProperty("max_completion_tokens");
  });

  it("gemini：temperature を送らず、ストリーミングでは stream_options.include_usage を送る", async () => {
    const fetchMock = sseFetch([delta("あ"), finish("stop")]);
    await drain(createChatBackend(gemini, fetchMock, REQUEST_PROFILES.gemini).stream(base()));
    const body = sentBody(fetchMock);
    expect(body).not.toHaveProperty("temperature");
    expect(body).toMatchObject({ max_tokens: 100, stream_options: { include_usage: true } });
    expect(body).not.toHaveProperty("store");
  });

  it("openai：temperature を送らず、max_completion_tokens と store: false を送る（complete では stream_options を送らない）", async () => {
    const fetchMock = jsonFetch(completion('{"a":1}'));
    await createChatBackend(openai, fetchMock, REQUEST_PROFILES.openai).complete(base());
    const body = sentBody(fetchMock);
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).toMatchObject({ max_completion_tokens: 100, store: false });
    expect(body).not.toHaveProperty("stream_options");
  });

  it("ストリームの最後に、choices が空で usage だけのチャンクが届いても、使用量として読む", async () => {
    const usageOnly = `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } })}\n\n`;
    const fetchMock = sseFetch([delta("本文"), finish("stop"), usageOnly, "data: [DONE]\n\n"]);
    const { text, result } = await drain(createChatBackend(openai, fetchMock, REQUEST_PROFILES.openai).stream(base()));
    expect(text).toBe("本文");
    expect(result).toEqual({ content: "", finishReason: "stop", usage: { promptTokens: 10, cachedPromptTokens: 0, completionTokens: 5 } });
  });
});
