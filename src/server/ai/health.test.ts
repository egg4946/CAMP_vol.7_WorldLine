import { describe, expect, it } from "vitest";
import { checkLmStudio } from "./health";

const env = { baseUrl: "http://127.0.0.1:1234", modelId: "qwen" };
const fakeFetch = (respond: () => Promise<Response>) => (async () => respond()) as unknown as typeof fetch;
const models = (data: unknown) => fakeFetch(async () => Response.json({ data }));

describe("checkLmStudio", () => {
  it("設定したモデルがロード済みなら MODEL_LOADED", async () => {
    const got = await checkLmStudio(env, models([{ id: "qwen", state: "loaded" }, { id: "other", state: "not-loaded" }]));
    expect(got).toEqual({ lmStudio: "MODEL_LOADED", configuredModel: "qwen", loadedModels: ["qwen"] });
  });

  it("モデルはあるが未ロードなら MODEL_NOT_LOADED（一覧にあるだけでは接続済みにしない）", async () => {
    expect((await checkLmStudio(env, models([{ id: "qwen", state: "not-loaded" }]))).lmStudio).toBe("MODEL_NOT_LOADED");
  });

  it("モデルが無ければ MODEL_NOT_FOUND", async () => {
    expect((await checkLmStudio(env, models([{ id: "other", state: "loaded" }]))).lmStudio).toBe("MODEL_NOT_FOUND");
  });

  it("応答の形が想定外なら INVALID_RESPONSE（到達不能とは区別する）", async () => {
    expect((await checkLmStudio(env, models("not an array"))).lmStudio).toBe("INVALID_RESPONSE");
    expect((await checkLmStudio(env, fakeFetch(async () => new Response("<html>", { status: 200 })))).lmStudio).toBe("INVALID_RESPONSE");
    expect((await checkLmStudio(env, fakeFetch(async () => new Response("", { status: 500 })))).lmStudio).toBe("INVALID_RESPONSE");
  });

  it("接続できなければ UNREACHABLE", async () => {
    expect((await checkLmStudio(env, fakeFetch(async () => Promise.reject(new TypeError("fetch failed"))))).lmStudio).toBe("UNREACHABLE");
  });

  it("接続先が127.0.0.1以外なら INVALID_CONFIGURATION（接続しない）", async () => {
    let called = false;
    const got = await checkLmStudio(
      { ...env, baseUrl: "http://192.168.0.10:1234" },
      fakeFetch(async () => {
        called = true;
        return Response.json({});
      }),
    );
    expect(got.lmStudio).toBe("INVALID_CONFIGURATION");
    expect(called).toBe(false);
  });
});
