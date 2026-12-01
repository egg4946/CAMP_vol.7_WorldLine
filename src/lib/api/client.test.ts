import { afterEach, describe, expect, it, vi } from "vitest";
import { endpoints } from "@/contracts/endpoints";
import { ApiClientError, buildPath, callApi, streamApi } from "./client";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(response: Response) {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("buildPath", () => {
  it("パスパラメータを埋め込み、エンコードする", () => {
    expect(buildPath("/api/worlds/{worldId}/nodes/{nodeId}", { worldId: "w 1", nodeId: "n/2" })).toBe("/api/worlds/w%201/nodes/n%2F2");
  });
  it("足りなければ例外", () => {
    expect(() => buildPath("/api/worlds/{worldId}", {})).toThrow("worldId");
  });
});

describe("callApi", () => {
  it("契約どおりのURL・メソッド・ボディで送り、応答を検証して返す", async () => {
    const persona = {
      id: "p1",
      occupation: "大学生",
      interests: ["ゲーム"],
      values: ["自由"],
      dailyLife: "",
      facts: [],
      storyPreference: { realism: 70, surprise: 50, conflict: 40 },
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const fetchMock = stubFetch(Response.json(persona, { status: 201 }));
    const result = await callApi(endpoints.createPersona, { body: { occupation: "大学生", interests: ["ゲーム"], values: ["自由"] } });
    expect(result).toEqual(persona);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/personas");
    expect(init.method).toBe("POST");
    // デフォルト値が埋まって送られる
    expect(JSON.parse(init.body as string)).toMatchObject({ dailyLife: "", storyPreference: { realism: 70 } });
  });

  it("エラー応答は ApiClientError（code付き）", async () => {
    stubFetch(Response.json({ error: { code: "NOT_FOUND", message: "ありません" } }, { status: 404 }));
    await expect(callApi(endpoints.getCurrentPersona)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });

  it("契約に合わない応答は INVALID_RESPONSE", async () => {
    stubFetch(Response.json({ unexpected: true }));
    const error = await callApi(endpoints.getHealth).catch((e) => e);
    expect(error).toBeInstanceOf(ApiClientError);
    expect(error.code).toBe("INVALID_RESPONSE");
  });

  it("必須の入力があるエンドポイントは options を省略できない（型で検査）", () => {
    stubFetch(Response.json({}));
    // @ts-expect-error body が必須
    void callApi(endpoints.createPersona).catch(() => {});
    // @ts-expect-error params が必須
    void callApi(endpoints.getWorld, {}).catch(() => {});
  });

  it("送る前にボディを検証する（不正ならfetchしない）", async () => {
    const fetchMock = stubFetch(Response.json({}));
    // @ts-expect-error 必須項目が無い
    await expect(callApi(endpoints.createPersona, { body: { occupation: "" } })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("streamApi", () => {
  it("SSEを1件ずつ検証して返す（チャンクの区切りがずれても読める）", async () => {
    const chunks = ['data: {"type":"simulating"}\n\n', 'data: {"type":"narrative_delta",', '"text":"あ"}\n\n'];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        for (const c of chunks) controller.enqueue(encoder.encode(c));
        controller.close();
      },
    });
    stubFetch(new Response(body, { headers: { "Content-Type": "text/event-stream" } }));

    const events = [];
    for await (const event of streamApi(endpoints.advanceWorldNode, {
      params: { worldId: "w1", nodeId: "n1" },
      body: { action: { type: "free_text", text: "様子を見る" } },
    })) {
      events.push(event);
    }
    expect(events).toEqual([{ type: "simulating" }, { type: "narrative_delta", text: "あ" }]);
  });
});
