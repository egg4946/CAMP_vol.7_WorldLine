import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineEndpoint } from "@/contracts/endpoint";
import { endpoints } from "@/contracts/endpoints";
import { ApiErrorBody } from "@/contracts/errors";
import { route, streamRoute } from "@/server/http/route";
import { ApiClientError, buildPath, callApi, parseSseData, streamApi } from "./client";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));

afterEach(() => vi.unstubAllGlobals());

function stubFetch(response: Response) {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** 文字列のチャンク列から、SSEの本文を返す Response を作る */
function sseResponse(chunks: string[], init: ResponseInit = {}) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream" }, ...init });
}

async function collect<T>(it: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of it) out.push(x);
  return out;
}

const advance = (chunks: string[]) => {
  stubFetch(sseResponse(chunks));
  return collect(
    streamApi(endpoints.advanceWorldNode, {
      params: { worldId: "w1", nodeId: "n1" },
      body: { requestId: "6f1c2b9e-3c1a-4c55-9a3e-2f6d8b7a1c40", action: { type: "free_text", text: "様子を見る" } },
    }),
  );
};

const persona = {
  id: "p1",
  occupation: "大学生",
  interests: ["ゲーム"],
  values: ["自由"],
  dailyLife: "",
  facts: [],
  storyPreference: { realism: 70, surprise: 50, conflict: 40 },
  people: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};
const health = { aiProvider: "mock", llm: "NOT_USED", configuredModel: null, availableModels: [] };

describe("buildPath", () => {
  it("パスパラメータを埋め込み、エンコードする", () => {
    expect(buildPath("/api/worlds/{worldId}/nodes/{nodeId}", { worldId: "w 1", nodeId: "n/2" })).toBe("/api/worlds/w%201/nodes/n%2F2");
  });
  it("足りなければ例外", () => {
    expect(() => buildPath("/api/worlds/{worldId}", {})).toThrow("worldId");
  });
});

describe("同意の版のヘッダー", () => {
  it("同意が要るAPIでは、同意の版を x-worldline-consent で送る。要らないAPIでは送らない", async () => {
    const fetchMock = stubFetch(Response.json(persona, { status: 201 }));
    await callApi(endpoints.createPersona, { body: { occupation: "大学生", interests: ["ゲーム"], values: ["自由"] }, consent: "consent-v2:openai" });
    expect((fetchMock.mock.calls[0][1].headers as Record<string, string>)["x-worldline-consent"]).toBe("consent-v2:openai");

    const healthMock = stubFetch(Response.json(health, { status: 200 }));
    await callApi(endpoints.getHealth, {});
    expect((healthMock.mock.calls[0][1].headers as Record<string, string>)["x-worldline-consent"]).toBeUndefined();
  });

  it("同意の記録が無ければヘッダーを付けない（サーバーが CONSENT_REQUIRED を返す）", async () => {
    const fetchMock = stubFetch(Response.json(persona, { status: 201 }));
    await callApi(endpoints.createPersona, { body: { occupation: "大学生", interests: ["ゲーム"], values: ["自由"] } });
    expect((fetchMock.mock.calls[0][1].headers as Record<string, string>)["x-worldline-consent"]).toBeUndefined();
  });
});

describe("callApi：成功", () => {
  it("契約どおりのURL・メソッドで、入力そのものを送る（正規化はサーバーが1回だけ行う）", async () => {
    const fetchMock = stubFetch(Response.json(persona, { status: 201 }));
    const body = { occupation: "大学生", interests: ["ゲーム"], values: ["自由"] };
    expect(await callApi(endpoints.createPersona, { body })).toEqual(persona);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/personas");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(body);
  });

  it("成功ステータスが契約と違えば INVALID_RESPONSE（例：200のはずが201）", async () => {
    stubFetch(Response.json(health, { status: 201 }));
    await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "INVALID_RESPONSE", status: 201 });
  });

  it("Content-Type がJSONでなければ INVALID_RESPONSE", async () => {
    stubFetch(new Response(JSON.stringify(health), { status: 200, headers: { "Content-Type": "text/html" } }));
    await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("エラー応答も Content-Type が application/json でなければ INVALID_RESPONSE（本文・コード・ステータスが合っていても）", async () => {
    const body = JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "失敗" } });
    stubFetch(new Response(body, { status: 500, headers: { "Content-Type": "text/plain" } }));
    await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    stubFetch(new Response(body, { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } }));
    await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("Content-Type はメディアタイプが完全に一致するときだけ受け付ける（部分一致では通さない。charset などの付加は可）", async () => {
    stubFetch(new Response(JSON.stringify(health), { status: 200, headers: { "Content-Type": "text/plain; note=application/json" } }));
    await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    stubFetch(new Response(JSON.stringify(health), { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } }));
    await expect(callApi(endpoints.getHealth)).resolves.toEqual(health);
  });

  it("本文が契約に合わなければ INVALID_RESPONSE", async () => {
    stubFetch(Response.json({ unexpected: true }));
    await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});

describe("callApi：エラー", () => {
  it("契約にあるコードとステータスの組なら、そのコードで失敗する", async () => {
    stubFetch(Response.json({ error: { code: "NOT_FOUND", message: "ありません" } }, { status: 404 }));
    await expect(callApi(endpoints.getCurrentPersona)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404, message: "ありません" });
  });

  it("そのエンドポイントが返さないはずのコードは INVALID_RESPONSE（例：health が NOT_FOUND）", async () => {
    stubFetch(Response.json({ error: { code: "NOT_FOUND", message: "x" } }, { status: 404 }));
    await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("コードとステータスが食い違えば INVALID_RESPONSE（例：503 + NOT_FOUND）", async () => {
    stubFetch(Response.json({ error: { code: "NOT_FOUND", message: "x" } }, { status: 503 }));
    await expect(callApi(endpoints.getCurrentPersona)).rejects.toMatchObject({ code: "INVALID_RESPONSE", status: 503 });
  });

  it("エラーの本文がJSONでなければ INVALID_RESPONSE", async () => {
    stubFetch(new Response("<html>404</html>", { status: 404, headers: { "Content-Type": "text/html" } }));
    await expect(callApi(endpoints.getCurrentPersona)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("接続できなければ NETWORK_ERROR", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });

  /** ヘッダーのあと、本文を読んでいる途中で failure を投げる応答 */
  function failingBody(status: number, failure: unknown) {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"aiPro'));
      },
      pull(controller) {
        controller.error(failure);
      },
    });
    return new Response(body, { status, headers: { "Content-Type": "application/json" } });
  }

  it("本文の読み取り中に中断されたら、契約違反ではなく中断（AbortError）としてそのまま投げる", async () => {
    const abort = new DOMException("中断", "AbortError");
    stubFetch(failingBody(200, abort));
    await expect(callApi(endpoints.getHealth)).rejects.toBe(abort);
    stubFetch(failingBody(500, abort));
    await expect(callApi(endpoints.getHealth)).rejects.toBe(abort);
  });

  it("本文の読み取り中の通信障害は NETWORK_ERROR（JSONの構文エラーとは区別する）", async () => {
    stubFetch(failingBody(200, new TypeError("network")));
    await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    stubFetch(new Response("{not json", { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("ヘッダーだけで契約違反と分かる応答は、本文の終わりを待たずに cancel して INVALID_RESPONSE", async () => {
    for (const [status, type] of [
      [500, "text/html"],
      [200, "text/html"],
      // 契約に無いステータス（getHealth は 404 を返さない）なら、JSONでも本文を待たない
      [404, "application/json"],
      [418, "application/json"],
    ] as const) {
      let cancelled = false;
      const endless = new ReadableStream<Uint8Array>({
        pull() {
          // 終わらない本文（cancel されなければ読み終わらない）
        },
        cancel() {
          cancelled = true;
        },
      });
      stubFetch(new Response(endless, { status, headers: { "Content-Type": type } }));
      await expect(callApi(endpoints.getHealth)).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
      expect(cancelled, `${status} ${type}`).toBe(true);
    }
  });

  it("送る前に入力を検証する（不正なら INVALID_REQUEST で、送信しない）", async () => {
    const fetchMock = stubFetch(Response.json({}));
    // @ts-expect-error 必須項目が無い
    await expect(callApi(endpoints.createPersona, { body: { occupation: "" } })).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("必須の入力があるエンドポイントは options を省略できない（型で検査）", () => {
    stubFetch(Response.json({}));
    // @ts-expect-error body が必須
    void callApi(endpoints.createPersona).catch(() => {});
    // @ts-expect-error params が必須
    void callApi(endpoints.getWorld, {}).catch(() => {});
  });
});

describe("parseSseData", () => {
  async function* from(chunks: string[]) {
    for (const c of chunks) yield c;
  }

  it("\\n・\\r\\n・\\r のどの改行でも、チャンクの境界がどこでも読める", async () => {
    const text = 'data: {"a":1}\r\n\r\ndata: {"b":2}\n\ndata: {"c":3}\r\r';
    // 1文字ずつに分割しても、改行の途中で分割しても同じ結果になる
    for (const size of [1, 2, 3, 5, 100]) {
      const chunks = text.match(new RegExp(`[\\s\\S]{1,${size}}`, "g"))!;
      expect(await collect(parseSseData(from(chunks))), `size=${size}`).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
    }
  });

  it("空行で終わっていない最後のイベントは捨てる", async () => {
    expect(await collect(parseSseData(from(['data: {"a":1}\n\n', 'data: {"b"'])))).toEqual(['{"a":1}']);
  });

  it("コメント行や他のフィールドは無視し、複数の data 行は改行でつなぐ", async () => {
    expect(await collect(parseSseData(from([": ping\nevent: x\ndata: 1\ndata: 2\n\n"])))).toEqual(["1\n2"]);
  });
});

describe("streamApi", () => {
  const node = {
    id: "n2",
    worldId: "w1",
    parentId: "n1",
    turn: 1,
    state: {
      turn: 1,
      currentDate: "2026-12-03T00:00:00+09:00",
      premise: "p",
      protagonist: {
        occupation: "大学生",
        money: null,
        abilities: [],
        currentGoals: [],
        stats: { stamina: 50, morale: 50, reputation: 50, mastery: 50 },
      },
      rules: [],
      characters: [],
      bonds: [],
      eventHistory: [],
      pendingDecision: null,
    },
    narrative: "…",
    choices: [
      { id: "c1", label: "A", kind: "persona_aligned", intent: { kind: "rest", targetCharacterId: null, factId: null, approach: "careful", summary: "休む" } },
      { id: "c2", label: "B", kind: "unexpected", intent: { kind: "other", targetCharacterId: null, factId: null, approach: "bold", summary: "動く" } },
    ],
    choiceTaken: { type: "free_text", text: "様子を見る" },
    createdAt: "2026-12-01T00:00:00.000Z",
  };
  const done = `data: ${JSON.stringify({ type: "done", node })}\n\n`;

  it("イベントを1件ずつ検証して返し、done で終わる（改行がチャンクをまたいでも読める）", async () => {
    const resolved = `data: ${JSON.stringify({ type: "action_resolved", action: { summary: "様子を見る", level: "success" } })}\n\n`;
    const got = await advance(['data: {"type":"simulating"}\r', `\n\r\n${resolved}data: {"type":"narrative_delta",`, '"text":"あ"}\n\n', done]);
    expect(got.map((e) => e.type)).toEqual(["simulating", "action_resolved", "narrative_delta", "done"]);
  });

  it("世界の出来事があるターン（action_resolved → event_selected → narrative_delta → done）も検証して返す", async () => {
    const resolved = `data: ${JSON.stringify({ type: "action_resolved", action: { summary: "友人Aと話す", level: "partial" } })}\n\n`;
    const selected = `data: ${JSON.stringify({ type: "event_selected", event: { id: "ev-3", title: "友人Aの相談", category: "relationship" } })}\n\n`;
    const got = await advance(['data: {"type":"simulating"}\n\n', resolved, selected, 'data: {"type":"narrative_delta","text":"あ"}\n\n', done]);
    expect(got.map((e) => e.type)).toEqual(["simulating", "action_resolved", "event_selected", "narrative_delta", "done"]);
  });

  it("通常のターンで action_resolved が無いまま done が届いたら INVALID_RESPONSE（done だけの再送は受け付ける）", async () => {
    await expect(advance(['data: {"type":"simulating"}\n\n', 'data: {"type":"narrative_delta","text":"あ"}\n\n', done])).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
    await expect(advance([done])).resolves.toHaveLength(1);
  });

  it("error イベントでも正常に終わる（イベントとして受け取る）", async () => {
    const got = await advance([`data: ${JSON.stringify({ type: "error", error: { code: "AI_TIMEOUT", message: "時間切れ" } })}\n\n`]);
    expect(got).toEqual([{ type: "error", error: { code: "AI_TIMEOUT", message: "時間切れ" } }]);
  });

  it("終端イベントの前に読み取りが失敗しても STREAM_INTERRUPTED（docs/api.md の決まりどおり）", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"type":"simulating"}\n\n'));
      },
      pull(controller) {
        controller.error(new TypeError("network"));
      },
    });
    stubFetch(new Response(body, { headers: { "Content-Type": "text/event-stream" } }));
    await expect(
      collect(
        streamApi(endpoints.advanceWorldNode, {
          params: { worldId: "w1", nodeId: "n1" },
          body: { requestId: "6f1c2b9e-3c1a-4c55-9a3e-2f6d8b7a1c40", action: { type: "free_text", text: "x" } },
        }),
      ),
    ).rejects.toMatchObject({ code: "STREAM_INTERRUPTED" });
  });

  it("終端イベントの前に切れたら STREAM_INTERRUPTED（途中のイベントは受け取れている）", async () => {
    const got: string[] = [];
    stubFetch(sseResponse(['data: {"type":"simulating"}\n\n']));
    const error = await (async () => {
      for await (const e of streamApi(endpoints.advanceWorldNode, {
        params: { worldId: "w1", nodeId: "n1" },
        body: { requestId: "6f1c2b9e-3c1a-4c55-9a3e-2f6d8b7a1c40", action: { type: "free_text", text: "x" } },
      })) {
        got.push(e.type);
      }
    })().catch((e) => e);
    expect(got).toEqual(["simulating"]);
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error.code).toBe("STREAM_INTERRUPTED");
  });

  it("JSONでないイベントは INVALID_RESPONSE", async () => {
    await expect(advance(["data: {oops\n\n"])).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("REQUEST_IN_PROGRESS は開始前の409なら ApiClientError として受け取り、ストリームの error イベントなら INVALID_RESPONSE", async () => {
    stubFetch(Response.json({ error: { code: "REQUEST_IN_PROGRESS", message: "処理中です" } }, { status: 409 }));
    await expect(
      collect(
        streamApi(endpoints.advanceWorldNode, {
          params: { worldId: "w1", nodeId: "n1" },
          body: { requestId: "6f1c2b9e-3c1a-4c55-9a3e-2f6d8b7a1c40", action: { type: "free_text", text: "様子を見る" } },
        }),
      ),
    ).rejects.toMatchObject({ code: "REQUEST_IN_PROGRESS", status: 409 });
    await expect(advance([`data: ${JSON.stringify({ type: "error", error: { code: "REQUEST_IN_PROGRESS", message: "処理中です" } })}\n\n`])).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });

  it("保存済みの requestId の再送では done だけが届き、それで正常に終わる", async () => {
    const got = await advance([done]);
    expect(got.map((e) => e.type)).toEqual(["done"]);
  });

  it("error イベントのコードが、そのエンドポイントの契約に無ければ INVALID_RESPONSE", async () => {
    const narrow = defineEndpoint({
      id: "testNarrowSse",
      availability: "available",
      player: "none",
      method: "get",
      path: "/api/test-narrow-sse",
      tag: "Test",
      summary: "t",
      response: {
        kind: "sse",
        status: 200,
        schema: z.discriminatedUnion("type", [z.object({ type: z.literal("done") }), z.object({ type: z.literal("error"), error: ApiErrorBody })]),
        terminalEventTypes: ["done", "error"],
        description: "t",
      },
      errors: [],
    });
    stubFetch(sseResponse([`data: ${JSON.stringify({ type: "error", error: { code: "AI_TIMEOUT", message: "時間切れ" } })}\n\n`]));
    await expect(collect(streamApi(narrow, {}))).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    stubFetch(sseResponse([`data: ${JSON.stringify({ type: "error", error: { code: "INTERNAL_ERROR", message: "失敗" } })}\n\n`]));
    await expect(collect(streamApi(narrow, {}))).resolves.toEqual([{ type: "error", error: { code: "INTERNAL_ERROR", message: "失敗" } }]);
  });

  it("契約に無いイベントは INVALID_RESPONSE", async () => {
    await expect(advance(['data: {"type":"unknown"}\n\n'])).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("Content-Type が text/event-stream でなければ INVALID_RESPONSE", async () => {
    stubFetch(Response.json({}));
    await expect(
      collect(streamApi(endpoints.advanceWorldNode, { params: { worldId: "w", nodeId: "n" }, body: { requestId: "6f1c2b9e-3c1a-4c55-9a3e-2f6d8b7a1c40", action: { type: "free_text", text: "x" } } })),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("ストリーム開始前のエラーも、Content-Type が application/json でなければ INVALID_RESPONSE", async () => {
    const body = JSON.stringify({ error: { code: "CONFLICT", message: "その選択肢はありません" } });
    stubFetch(new Response(body, { status: 409, headers: { "Content-Type": "text/plain" } }));
    await expect(
      collect(streamApi(endpoints.advanceWorldNode, { params: { worldId: "w", nodeId: "n" }, body: { requestId: "6f1c2b9e-3c1a-4c55-9a3e-2f6d8b7a1c40", action: { type: "free_text", text: "x" } } })),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("ストリーム開始前のエラー（JSON）は、契約のコードで失敗する", async () => {
    stubFetch(Response.json({ error: { code: "CONFLICT", message: "その選択肢はありません" } }, { status: 409 }));
    await expect(
      collect(streamApi(endpoints.advanceWorldNode, { params: { worldId: "w", nodeId: "n" }, body: { requestId: "6f1c2b9e-3c1a-4c55-9a3e-2f6d8b7a1c40", action: { type: "choice", choiceId: "x" } } })),
    ).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
  });
});

describe("サーバーとクライアントの往復（route() / streamRoute() と接続）", () => {
  /** fetch を、Route Handler を直接呼ぶものに置き換える */
  function connect(handler: (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>, params = {}) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => handler(new Request(`http://localhost${url}`, init), { params: Promise.resolve(params) })),
    );
  }

  it("入力に変換（transform）があっても、正規化はサーバーで1回だけ行われる", async () => {
    const ep = defineEndpoint({
      id: "testTransform",
      availability: "available",
      player: "none",
      method: "post",
      path: "/api/test",
      tag: "Test",
      summary: "t",
      body: z.object({ n: z.string().transform((s) => Number(s)) }),
      response: { kind: "json", status: 200, schema: z.object({ doubled: z.number() }), description: "ok" },
      errors: [],
    });
    connect(route(ep, async ({ body }) => ({ doubled: body.n * 2 })));
    expect(await callApi(ep, { body: { n: "21" } })).toEqual({ doubled: 42 });
  });

  it("ストリームの往復：サーバーが送ったイベントをそのまま受け取れる", async () => {
    const ep = defineEndpoint({
      id: "testSse",
      availability: "available",
      player: "none",
      method: "post",
      path: "/api/test-sse",
      tag: "Test",
      summary: "t",
      response: {
        kind: "sse",
        status: 200,
        schema: z.discriminatedUnion("type", [
          z.object({ type: z.literal("tick"), n: z.number() }),
          z.object({ type: z.literal("done") }),
          z.object({ type: z.literal("error"), error: ApiErrorBody }),
        ]),
        terminalEventTypes: ["done", "error"],
        description: "ok",
      },
      errors: [],
    });
    connect(
      streamRoute(ep, async () =>
        (async function* () {
          yield { type: "tick" as const, n: 1 };
          yield { type: "done" as const };
        })(),
      ),
    );
    expect(await collect(streamApi(ep, {}))).toEqual([{ type: "tick", n: 1 }, { type: "done" }]);
  });
});
