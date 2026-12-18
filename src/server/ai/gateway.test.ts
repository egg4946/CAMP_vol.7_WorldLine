/**
 * GroqやLM Studioを使わずに、AiGateway の失敗・期限・中断の扱いを検査する（通信の境界 ChatBackend を偽物に差し替える）。
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ChatHttpError, type ChatBackend, type ChatRequest, type ChatResult, type FinishReason } from "./chat-completions";
import { REQUEST_PROFILES, type AiConfig } from "./config";
import { AiError } from "./errors";
import { AiGateway, onAiCall, type AiCallRecord } from "./gateway";

const KEY = "gsk_test_secret_value";

const ok = (content: string, finishReason: FinishReason = "stop"): ChatResult => ({
  content,
  finishReason,
  usage: { promptTokens: 10, cachedPromptTokens: 4, completionTokens: 5 },
});

/** signal が中断されるまで終わらない生成（中断されると fetch と同じく signal.reason で失敗する） */
function hanging(signal: AbortSignal) {
  return new Promise<ChatResult>((_resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
}

/** 中断を無視して、決まった時間がたってから終わる生成（中断に従わない通信の想定） */
function slow(ms: number) {
  return new Promise<ChatResult>((resolve) => setTimeout(() => resolve(ok('{"answer":0}')), ms));
}

function config(overrides: Partial<AiConfig["structured"]> = {}): AiConfig {
  return {
    endpoint: { provider: "groq", baseUrl: "https://api.groq.com/openai/v1", apiKey: KEY, modelId: "test-model" },
    request: REQUEST_PROFILES.groq,
    strictSchema: false,
    reasoningEffort: null,
    maxConcurrency: 1,
    maxQueue: 4,
    structured: { temperature: 0, maxTokens: 100, timeoutMs: 1000, repairAttempts: 1, ...overrides },
    narrative: { temperature: 0, maxTokens: 100, timeoutMs: 1000 },
  };
}

type StreamFn = ChatBackend["stream"];

function gatewayWith(complete: (req: ChatRequest) => Promise<ChatResult>, cfg = config(), stream?: StreamFn) {
  const completeMock = vi.fn(complete);
  const backend: ChatBackend = {
    complete: completeMock,
    stream:
      stream ??
      async function* () {
        throw new Error("stream は使わない");
      },
  };
  return { gateway: new AiGateway(cfg, backend), complete: completeMock };
}

/** 文章を順に返してから、結果を返す偽のストリーム */
function streamOf(parts: string[], result: ChatResult | Error): StreamFn {
  return async function* () {
    for (const p of parts) yield p;
    if (result instanceof Error) throw result;
    return result;
  };
}

const Schema = z.object({ answer: z.number() });
const prompt = { system: "s", user: "u" };
const quiet = () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  return { warn, error, info, restore: () => [warn, error, info].forEach((s) => s.mockRestore()) };
};

describe("AiGateway.generateStructured", () => {
  it("スキーマどおりのJSONを返す", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => ok('{"answer":42}'));
    expect(await gateway.generateStructured(prompt, Schema)).toEqual({ answer: 42 });
    spy.restore();
  });

  it("生成を縛るJSON Schemaには maxLength を含めない（生成が遅くなるため）。長さは生成後に検証し、違反なら作り直す", async () => {
    const spy = quiet();
    const Limited = z.object({ id: z.string().min(1).max(3), list: z.array(z.string().max(2)).max(2) });
    const outputs = ['{"id":"toolong","list":[]}', '{"id":"ok","list":["a"]}'];
    const { gateway, complete } = gatewayWith(async () => ok(outputs.shift()!));
    expect(await gateway.generateStructured(prompt, Limited)).toEqual({ id: "ok", list: ["a"] });
    const sent = JSON.stringify(complete.mock.calls[0][0].jsonSchema?.schema);
    expect(sent).not.toContain("maxLength");
    expect(sent).toContain('"minLength":1');
    expect(sent).toContain('"maxItems":2');
    expect(complete).toHaveBeenCalledTimes(2);
    spy.restore();
  });

  it("送る jsonSchema.strict は config.strictSchema と同じ", async () => {
    const spy = quiet();
    for (const strictSchema of [true, false]) {
      const { gateway, complete } = gatewayWith(async () => ok('{"answer":1}'), { ...config(), strictSchema });
      await gateway.generateStructured(prompt, Schema);
      expect(complete.mock.calls[0][0].jsonSchema?.strict).toBe(strictSchema);
    }
    spy.restore();
  });

  it("JSONやスキーマが不正なら、修復を指示して作り直す", async () => {
    const spy = quiet();
    const outputs = ["not json", '{"answer":1}'];
    const { gateway, complete } = gatewayWith(async () => ok(outputs.shift()!));
    expect(await gateway.generateStructured(prompt, Schema)).toEqual({ answer: 1 });
    expect(complete).toHaveBeenCalledTimes(2);
    expect(complete.mock.calls[1][0].messages.at(-1)?.content).toContain("検証に失敗しました");
    spy.restore();
  });

  it("作り直しても不正なら AI_INVALID_OUTPUT", async () => {
    const spy = quiet();
    const { gateway, complete } = gatewayWith(async () => ok('{"answer":"x"}'));
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
    expect(complete).toHaveBeenCalledTimes(2);
    spy.restore();
  });

  it("出力上限で切れたJSON（finishReason=length）は使わず作り直す", async () => {
    const spy = quiet();
    const outputs = [ok('{"answer":', "length"), ok('{"answer":3}')];
    const { gateway, complete } = gatewayWith(async () => outputs.shift()!);
    expect(await gateway.generateStructured(prompt, Schema)).toEqual({ answer: 3 });
    expect(complete).toHaveBeenCalledTimes(2);
    spy.restore();
  });

  it("接続の失敗は作り直さず、すぐ AI_UNAVAILABLE", async () => {
    const { gateway, complete } = gatewayWith(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it("モデルが使えない（HTTP 404）なら作り直さず AI_UNAVAILABLE", async () => {
    const spy = quiet();
    const { gateway, complete } = gatewayWith(async () => {
      throw new ChatHttpError(404, null, "model not found");
    });
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(spy.error).toHaveBeenCalled();
    spy.restore();
  });

  it("Groqが出力の検証に失敗した（HTTP 400 json_validate_failed）なら、不正な出力と同じく作り直す", async () => {
    const spy = quiet();
    let calls = 0;
    const { gateway, complete } = gatewayWith(async () => {
      calls++;
      if (calls === 1) throw new ChatHttpError(400, null, "Failed to validate JSON", "json_validate_failed");
      return ok('{"answer":5}');
    });
    expect(await gateway.generateStructured(prompt, Schema)).toEqual({ answer: 5 });
    expect(complete).toHaveBeenCalledTimes(2);
    spy.restore();
  });

  it("ほかの HTTP 400 は作り直さず AI_UNAVAILABLE", async () => {
    const spy = quiet();
    const { gateway, complete } = gatewayWith(async () => {
      throw new ChatHttpError(400, null, "invalid schema", "invalid_request_error");
    });
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    expect(complete).toHaveBeenCalledTimes(1);
    spy.restore();
  });

  it("利用上限（HTTP 429）なら AI_BUSY。メッセージに待つ秒数が入る", async () => {
    const { gateway } = gatewayWith(async () => {
      throw new ChatHttpError(429, 7, "Rate limit reached");
    });
    const error = await gateway.generateStructured(prompt, Schema).catch((e) => e);
    expect(error).toMatchObject({ code: "AI_BUSY" });
    expect(error.message).toContain("7秒");
  });

  it("待つ秒数は、表示文を解析しなくても数値のまま受け取れる（小数も、不明なら null）", async () => {
    for (const [retryAfter, expected] of [[12.5, 12.5], [null, null]] as const) {
      const { gateway } = gatewayWith(async () => {
        throw new ChatHttpError(429, retryAfter, "Rate limit reached");
      });
      const error = await gateway.generateStructured(prompt, Schema).catch((e) => e);
      expect(error).toMatchObject({ code: "AI_BUSY", retryAfterSeconds: expected });
    }
  });

  it("認証の失敗（HTTP 401）なら AI_UNAVAILABLE。メッセージにAPIキーが含まれない", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => {
      throw new ChatHttpError(401, null, "Invalid API Key");
    });
    const error = await gateway.generateStructured(prompt, Schema).catch((e) => e);
    expect(error).toMatchObject({ code: "AI_UNAVAILABLE" });
    expect(error.message).toContain("APIキー");
    expect(error.message).not.toContain(KEY);
    spy.restore();
  });

  it("成功したら使用量（トークン数）をログに出す。プロンプト本文は出さない", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => ok('{"answer":1}'));
    await gateway.generateStructured({ system: "秘密のシステム", user: "秘密の人物像" }, Schema);
    const logged = spy.info.mock.calls.flat().join(" ");
    expect(logged).toContain("10");
    expect(logged).toContain("5");
    expect(logged).toContain("キャッシュ 4");
    expect(logged).not.toContain("秘密");
    spy.restore();
  });

  it("制限時間を超えたら AI_TIMEOUT", async () => {
    const { gateway } = gatewayWith((req) => hanging(req.signal), config({ timeoutMs: 50 }));
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_TIMEOUT" });
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
  });

  it("制限時間は待ち行列に入った時点から数える（待っている間に期限切れ → AI_TIMEOUT、枠は残らない）", async () => {
    // 1つ目が中断に従わず 200ms 枠を占有し続ける。2つ目は待っている間（60ms）に期限切れになる
    const { gateway, complete } = gatewayWith(() => slow(200), config({ timeoutMs: 60 }));
    const first = gateway.generateStructured(prompt, Schema);
    const started = Date.now();
    const second = gateway.generateStructured(prompt, Schema);
    await expect(second).rejects.toMatchObject({ code: "AI_TIMEOUT" });
    expect(Date.now() - started).toBeLessThan(180);
    // 1つ目も、生成が終わった時点で期限切れなので成功にしない
    await expect(first).rejects.toMatchObject({ code: "AI_TIMEOUT" });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
  });

  it("呼び出し側の中断（クライアントの切断）は、生成にも伝わり、AiErrorではなく中断として失敗する", async () => {
    const { gateway } = gatewayWith((req) => hanging(req.signal));
    const controller = new AbortController();
    const pending = gateway.generateStructured(prompt, Schema, { signal: controller.signal });
    controller.abort();
    const error = await pending.catch((e) => e);
    expect(error).not.toBeInstanceOf(AiError);
    expect(error.name).toBe("AbortError");
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
  });

  it("待ち行列が満杯なら AI_BUSY", async () => {
    const cfg = { ...config({ timeoutMs: 200 }), maxQueue: 1 };
    const { gateway } = gatewayWith((req) => hanging(req.signal), cfg);
    const a = gateway.generateStructured(prompt, Schema).catch(() => {});
    const b = gateway.generateStructured(prompt, Schema).catch(() => {});
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_BUSY" });
    await Promise.all([a, b]);
  });
});

describe("ログにユーザーの入力やAIの生成文を出さない", () => {
  const SECRET = "秘密の入力ひみつ";
  const logged = (spy: ReturnType<typeof quiet>) =>
    [spy.warn, spy.error, spy.info].flatMap((s) => s.mock.calls.flat()).map(String).join("\n");

  it("HTTPエラー（429以外）の説明はログに出さず、状態とコードだけを出す", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => {
      throw new ChatHttpError(400, null, `bad request: ${SECRET}`, "invalid_request_error");
    });
    await gateway.generateStructured(prompt, Schema).catch(() => {});
    const text = logged(spy);
    expect(text).not.toContain(SECRET);
    expect(text).toContain("400");
    expect(text).toContain("invalid_request_error");
    spy.restore();
  });

  it("Groqの json_validate_failed の説明（生成文を含みうる）はログに出さない", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => {
      throw new ChatHttpError(400, null, `failed_generation: ${SECRET}`, "json_validate_failed");
    });
    await gateway.generateStructured(prompt, Schema).catch(() => {});
    expect(logged(spy)).not.toContain(SECRET);
    spy.restore();
  });

  it("出力の検証に失敗しても、生成文はログに出さない（JSONでない・スキーマ違反のどちらでも）", async () => {
    const spy = quiet();
    const outputs = [`${SECRET} は JSON ではない`, JSON.stringify({ answer: SECRET })];
    const { gateway } = gatewayWith(async () => ok(outputs.shift() ?? ""));
    await gateway.generateStructured(prompt, Schema).catch(() => {});
    expect(logged(spy)).not.toContain(SECRET);
    spy.restore();
  });

  it("使用量のログは試行番号を持ち、作り直しの分と1回目を区別できる。使用量が返らない試行も「不明」として1行出す", async () => {
    const spy = quiet();
    const results: ChatResult[] = [{ content: "not json", finishReason: "stop", usage: null }, ok('{"answer":1}')];
    const { gateway } = gatewayWith(async () => results.shift()!);
    await gateway.generateStructured(prompt, Schema);
    const lines = spy.info.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("AI使用量"));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("1/2回目");
    expect(lines[0]).toContain("不明");
    expect(lines[1]).toContain("2/2回目");
    expect(lines[1]).toContain("入力 10");
    spy.restore();
  });

  it("上流を呼んで失敗した試行（429・通信エラー）も、番号付きで使用量「不明」を1行出す", async () => {
    for (const failure of [new ChatHttpError(429, 5, "x", "rate_limit_exceeded"), new TypeError("fetch failed")]) {
      const spy = quiet();
      const { gateway } = gatewayWith(async () => {
        throw failure;
      });
      await gateway.generateStructured(prompt, Schema).catch(() => {});
      const lines = spy.info.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("AI使用量"));
      expect(lines, failure.message).toEqual(["AI使用量（構造化出力・1/2回目）: 不明"]);
      spy.restore();
    }
  });

  it("描写のストリームが上流の例外で失敗しても、使用量「不明」を1行出す", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => ok(""), config(), streamOf(["あ"], new ChatHttpError(429, 5, "x", "rate_limit_exceeded")));
    await (async () => {
      for await (const _ of gateway.streamText(prompt)) void _;
    })().catch(() => {});
    const lines = spy.info.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith("AI使用量"));
    expect(lines).toEqual(["AI使用量（物語の描写・1/1回目）: 不明"]);
    spy.restore();
  });

  it("待ち行列で止まり、上流を呼んでいない場合は使用量の行を出さない", async () => {
    const spy = quiet();
    const cfg = { ...config({ timeoutMs: 200 }), maxQueue: 1 };
    const { gateway } = gatewayWith((req) => hanging(req.signal), cfg);
    const a = gateway.generateStructured(prompt, Schema).catch(() => {});
    const b = gateway.generateStructured(prompt, Schema).catch(() => {});
    await gateway.generateStructured(prompt, Schema).catch(() => {});
    const before = spy.info.mock.calls.filter((c) => String(c[0]).startsWith("AI使用量")).length;
    expect(before).toBe(0);
    await Promise.all([a, b]);
    spy.restore();
  });

  it("スキーマの列挙値（主人公の目標文など）が入った検証エラーでも、その値はログに出さず、種別と件数だけを出す", async () => {
    const spy = quiet();
    const WithGoal = z.object({ goal: z.enum([SECRET]) });
    const { gateway } = gatewayWith(async () => ok(JSON.stringify({ goal: "別の値" })));
    await gateway.generateStructured(prompt, WithGoal).catch(() => {});
    const text = logged(spy);
    expect(text).not.toContain(SECRET);
    expect(text).toContain("invalid_value");
    spy.restore();
  });

  it("上流のエラーコードは、知っているものだけをログに出す（任意の文字列は「その他」）", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => {
      throw new ChatHttpError(400, null, "x", `custom_${SECRET}`);
    });
    await gateway.generateStructured(prompt, Schema).catch(() => {});
    const text = logged(spy);
    expect(text).not.toContain(SECRET);
    expect(text).toContain("その他");
    spy.restore();
  });

  it("429 はログに上限の種類と数字だけを出し、それ以外の説明は出さない", async () => {
    const spy = quiet();
    const detail = `Rate limit reached for model \`m\` in organization \`org_x\` on tokens per minute (TPM): Limit 8000, Used 7507, Requested 2418. ${SECRET}`;
    const { gateway } = gatewayWith(async () => {
      throw new ChatHttpError(429, 15, detail, "rate_limit_exceeded");
    });
    await gateway.generateStructured(prompt, Schema).catch(() => {});
    const text = logged(spy);
    expect(text).toContain("TPM");
    expect(text).toContain("8000");
    expect(text).toContain("7507");
    expect(text).toContain("2418");
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("org_x");
    spy.restore();
  });
});

describe("AiGateway.streamText", () => {
  async function read(gen: AsyncIterable<string>) {
    let text = "";
    for await (const t of gen) text += t;
    return text;
  }

  it("通信が返した文章を順に返す", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => ok(""), config(), streamOf(["あ", "い"], ok("")));
    expect(await read(gateway.streamText(prompt))).toBe("あい");
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
    spy.restore();
  });

  it("生成が途中で失敗したら AI_UNAVAILABLE（途中までの文章を成功扱いにしない）", async () => {
    const { gateway } = gatewayWith(async () => ok(""), config(), streamOf(["あ"], new Error("AIサービスの応答が途中で切れました。")));
    await expect(read(gateway.streamText(prompt))).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
  });

  it("想定外の理由（finishReason=other）で止まったら AI_UNAVAILABLE", async () => {
    const { gateway } = gatewayWith(async () => ok(""), config(), streamOf(["あ"], ok("", "other")));
    await expect(read(gateway.streamText(prompt))).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
  });

  it("出力上限で切れた（finishReason=length）なら警告だけ出して、文章はそのまま返す", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => ok(""), config(), streamOf(["あ"], ok("", "length")));
    expect(await read(gateway.streamText(prompt))).toBe("あ");
    expect(spy.warn).toHaveBeenCalled();
    spy.restore();
  });

  it("見える文章が無いまま終わったら AI_INVALID_OUTPUT（思考で出力上限を使い切った空の描写を成功扱いにしない）", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => ok(""), config(), streamOf([], ok("", "length")));
    await expect(read(gateway.streamText(prompt))).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
    spy.restore();
  });

  it("空白と改行だけで終わっても AI_INVALID_OUTPUT", async () => {
    const spy = quiet();
    const { gateway } = gatewayWith(async () => ok(""), config(), streamOf(["\n", "　 "], ok("")));
    await expect(read(gateway.streamText(prompt))).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
    spy.restore();
  });

  it("利用上限（HTTP 429）なら AI_BUSY", async () => {
    const { gateway } = gatewayWith(async () => ok(""), config(), streamOf([], new ChatHttpError(429, null, "slow down")));
    await expect(read(gateway.streamText(prompt))).rejects.toMatchObject({ code: "AI_BUSY" });
  });

  it("制限時間を超えたら AI_TIMEOUT", async () => {
    const cfg = { ...config(), narrative: { temperature: 0, maxTokens: 10, timeoutMs: 50 } };
    const stream: StreamFn = async function* (req) {
      return await hanging(req.signal);
    };
    const { gateway } = gatewayWith(async () => ok(""), cfg, stream);
    await expect(read(gateway.streamText(prompt))).rejects.toMatchObject({ code: "AI_TIMEOUT" });
  });
});

describe("onAiCall（測定用の記録）", () => {
  function collect() {
    const records: AiCallRecord[] = [];
    const off = onAiCall((r) => records.push(r));
    return { records, off };
  }

  it("構造化出力の試行ごとに、使用量と zod の検証を通ったかを届ける（作り直しも1件ずつ）", async () => {
    const q = quiet();
    const { records, off } = collect();
    const replies = [ok("not json"), ok('{"answer":1}')];
    const { gateway } = gatewayWith(async () => replies.shift()!);
    await gateway.generateStructured(prompt, Schema);
    off();
    q.restore();
    expect(records.map((r) => ({ kind: r.kind, attempt: r.attempt, maxAttempts: r.maxAttempts, valid: r.valid, modelId: r.modelId }))).toEqual([
      { kind: "structured", attempt: 1, maxAttempts: 2, valid: false, modelId: "test-model" },
      { kind: "structured", attempt: 2, maxAttempts: 2, valid: true, modelId: "test-model" },
    ]);
    expect(records[1].usage).toEqual({ promptTokens: 10, cachedPromptTokens: 4, completionTokens: 5 });
    expect(records.every((r) => r.ms >= 0)).toBe(true);
  });

  it("上流が失敗した試行は、使用量 null・検証は null で届ける", async () => {
    const q = quiet();
    const { records, off } = collect();
    const { gateway } = gatewayWith(async () => {
      throw new ChatHttpError(429, 3, "rate limit");
    });
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toBeInstanceOf(AiError);
    off();
    q.restore();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ kind: "structured", usage: null, valid: null });
  });

  it("物語の描写は kind: narrative、検証は null で届け、解除したあとは届かない", async () => {
    const q = quiet();
    const { records, off } = collect();
    const { gateway } = gatewayWith(async () => ok("{}"), config(), streamOf(["本文"], ok("")));
    for await (const _ of gateway.streamText(prompt)) void _;
    off();
    for await (const _ of gateway.streamText(prompt)) void _;
    q.restore();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ kind: "narrative", valid: null, attempt: 1, maxAttempts: 1 });
  });
});
