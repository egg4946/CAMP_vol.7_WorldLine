import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GEMINI_BASE_URL, GROQ_BASE_URL, OPENAI_BASE_URL } from "./config";
import { checkLlm, checkLlmCached, clearLlmHealthCache, forPublic, HEALTH_CACHE_MS } from "./health";

const KEY = "gsk_test_secret_value";
const fakeFetch = (respond: () => Promise<Response>) => vi.fn<typeof fetch>(async () => respond());
const models = (data: unknown) => fakeFetch(async () => Response.json({ data }));

afterEach(() => vi.unstubAllEnvs());

describe("checkLlm: lmstudio", () => {
  beforeEach(() => {
    vi.stubEnv("LM_STUDIO_BASE_URL", "http://127.0.0.1:1234");
    vi.stubEnv("LM_STUDIO_MODEL_ID", "qwen");
  });

  it("設定したモデルがロード済みなら READY", async () => {
    const got = await checkLlm("lmstudio", models([{ id: "qwen", state: "loaded" }, { id: "other", state: "not-loaded" }]));
    expect(got).toEqual({ llm: "READY", configuredModel: "qwen", availableModels: ["qwen"] });
  });

  it("モデルはあるが未ロードなら MODEL_NOT_LOADED（一覧にあるだけでは接続済みにしない）", async () => {
    expect((await checkLlm("lmstudio", models([{ id: "qwen", state: "not-loaded" }]))).llm).toBe("MODEL_NOT_LOADED");
  });

  it("モデルが無ければ MODEL_NOT_FOUND", async () => {
    expect((await checkLlm("lmstudio", models([{ id: "other", state: "loaded" }]))).llm).toBe("MODEL_NOT_FOUND");
  });

  it("応答の形が想定外なら INVALID_RESPONSE（到達不能とは区別する）", async () => {
    expect((await checkLlm("lmstudio", models("not an array"))).llm).toBe("INVALID_RESPONSE");
    expect((await checkLlm("lmstudio", fakeFetch(async () => new Response("<html>", { status: 200 })))).llm).toBe("INVALID_RESPONSE");
    expect((await checkLlm("lmstudio", fakeFetch(async () => new Response("", { status: 500 })))).llm).toBe("INVALID_RESPONSE");
  });

  it("接続できなければ UNREACHABLE", async () => {
    expect((await checkLlm("lmstudio", fakeFetch(async () => Promise.reject(new TypeError("fetch failed"))))).llm).toBe("UNREACHABLE");
  });

  it("モデルIDが未設定なら INVALID_CONFIGURATION（接続しない。モデルが無い・到達できないとは区別する）", async () => {
    vi.stubEnv("LM_STUDIO_MODEL_ID", "");
    const fetchMock = models([{ id: "qwen", state: "loaded" }]);
    expect(await checkLlm("lmstudio", fetchMock)).toEqual({ llm: "INVALID_CONFIGURATION", configuredModel: null, availableModels: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("接続先が127.0.0.1以外なら INVALID_CONFIGURATION（接続しない）", async () => {
    vi.stubEnv("LM_STUDIO_BASE_URL", "http://192.168.0.10:1234");
    const fetchMock = fakeFetch(async () => Response.json({}));
    expect((await checkLlm("lmstudio", fetchMock)).llm).toBe("INVALID_CONFIGURATION");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("checkLlm: groq", () => {
  beforeEach(() => {
    vi.stubEnv("GROQ_API_KEY", KEY);
    vi.stubEnv("GROQ_MODEL_ID", "openai/gpt-oss-120b");
  });

  it("一覧に設定モデルがあれば READY", async () => {
    const got = await checkLlm("groq", models([{ id: "openai/gpt-oss-120b" }, { id: "qwen/qwen3.8-27b" }]));
    expect(got).toEqual({
      llm: "READY",
      configuredModel: "openai/gpt-oss-120b",
      availableModels: ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"],
    });
  });

  it("一覧に設定モデルが無ければ MODEL_NOT_FOUND", async () => {
    expect((await checkLlm("groq", models([{ id: "qwen/qwen3.8-27b" }]))).llm).toBe("MODEL_NOT_FOUND");
  });

  it("APIキーを付けて GROQ_BASE_URL/models を呼ぶ（トークンを使う生成はしない）", async () => {
    const fetchMock = models([{ id: "openai/gpt-oss-120b" }]);
    await checkLlm("groq", fetchMock);
    expect(fetchMock.mock.calls[0][0]).toBe(`${GROQ_BASE_URL}/models`);
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("authorization")).toBe(`Bearer ${KEY}`);
  });

  it("401 / 403 なら UNAUTHORIZED", async () => {
    expect((await checkLlm("groq", fakeFetch(async () => new Response("", { status: 401 })))).llm).toBe("UNAUTHORIZED");
    expect((await checkLlm("groq", fakeFetch(async () => new Response("", { status: 403 })))).llm).toBe("UNAUTHORIZED");
  });

  it("接続できなければ UNREACHABLE", async () => {
    expect((await checkLlm("groq", fakeFetch(async () => Promise.reject(new TypeError("fetch failed"))))).llm).toBe("UNREACHABLE");
  });

  it("APIキーが未設定なら INVALID_CONFIGURATION（接続しない）", async () => {
    vi.stubEnv("GROQ_API_KEY", "");
    const fetchMock = models([]);
    expect(await checkLlm("groq", fetchMock)).toEqual({ llm: "INVALID_CONFIGURATION", configuredModel: "openai/gpt-oss-120b", availableModels: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("checkLlm: gemini", () => {
  beforeEach(() => {
    vi.stubEnv("GEMINI_API_KEY", KEY);
    vi.stubEnv("GEMINI_MODEL_ID", "gemini-3.8-flash");
  });

  it("一覧のIDが models/ 付きでも、設定のモデルと一致すれば READY（一覧は models/ を外して返す）", async () => {
    const fetchMock = models([{ id: "models/gemini-3.8-flash" }, { id: "models/gemini-3.6-flash" }]);
    expect(await checkLlm("gemini", fetchMock)).toEqual({
      llm: "READY",
      configuredModel: "gemini-3.8-flash",
      availableModels: ["gemini-3.8-flash", "gemini-3.6-flash"],
    });
    expect(fetchMock.mock.calls[0][0]).toBe(`${GEMINI_BASE_URL}/models`);
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("authorization")).toBe(`Bearer ${KEY}`);
  });

  it("一覧に無ければ MODEL_NOT_FOUND、401 なら UNAUTHORIZED", async () => {
    expect((await checkLlm("gemini", models([{ id: "models/other" }]))).llm).toBe("MODEL_NOT_FOUND");
    expect((await checkLlm("gemini", fakeFetch(async () => new Response("", { status: 401 })))).llm).toBe("UNAUTHORIZED");
  });

  it("APIキーが未設定なら INVALID_CONFIGURATION（接続しない）", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const fetchMock = models([]);
    expect((await checkLlm("gemini", fetchMock)).llm).toBe("INVALID_CONFIGURATION");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("checkLlm: openai", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", KEY);
    vi.stubEnv("OPENAI_MODEL_ID", "gpt-6-luna");
  });

  it("OPENAI_BASE_URL/models にモデルがあれば READY", async () => {
    const fetchMock = models([{ id: "gpt-6-luna" }]);
    expect((await checkLlm("openai", fetchMock)).llm).toBe("READY");
    expect(fetchMock.mock.calls[0][0]).toBe(`${OPENAI_BASE_URL}/models`);
  });

  it("一覧に無ければ MODEL_NOT_FOUND、403 なら UNAUTHORIZED、接続できなければ UNREACHABLE", async () => {
    expect((await checkLlm("openai", models([{ id: "gpt-5.4-nano" }]))).llm).toBe("MODEL_NOT_FOUND");
    expect((await checkLlm("openai", fakeFetch(async () => new Response("", { status: 403 })))).llm).toBe("UNAUTHORIZED");
    expect((await checkLlm("openai", fakeFetch(async () => Promise.reject(new TypeError("fetch failed"))))).llm).toBe("UNREACHABLE");
  });
});

describe("forPublic（設計書 2026-12-19 試遊2回目 13）", () => {
  it("本番ではモデル一覧を返さない（形は変えない）", () => {
    const status = { llm: "READY" as const, configuredModel: "m", availableModels: ["a", "b"] };
    expect(forPublic(status, "production")).toEqual({ llm: "READY", configuredModel: "m", availableModels: [] });
    expect(forPublic(status, "development").availableModels).toEqual(["a", "b"]);
    expect(forPublic(status, undefined).availableModels).toEqual(["a", "b"]);
  });
});

describe("checkLlmCached", () => {
  beforeEach(() => {
    clearLlmHealthCache();
    vi.stubEnv("OPENAI_API_KEY", KEY);
    vi.stubEnv("OPENAI_MODEL_ID", "gpt-6-luna");
  });

  it("READY の結果は60秒キャッシュし、過ぎたら取り直す", async () => {
    expect(HEALTH_CACHE_MS).toBe(60_000);
    const fetchMock = models([{ id: "gpt-6-luna" }]);
    expect((await checkLlmCached("openai", { now: 0, fetchImpl: fetchMock })).llm).toBe("READY");
    expect((await checkLlmCached("openai", { now: 59_999, fetchImpl: fetchMock })).llm).toBe("READY");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await checkLlmCached("openai", { now: 60_000, fetchImpl: fetchMock });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("READY でない結果はキャッシュしない（直ったらすぐ使える）", async () => {
    const down = fakeFetch(async () => Promise.reject(new TypeError("fetch failed")));
    expect((await checkLlmCached("openai", { now: 0, fetchImpl: down })).llm).toBe("UNREACHABLE");
    const up = models([{ id: "gpt-6-luna" }]);
    expect((await checkLlmCached("openai", { now: 1, fetchImpl: up })).llm).toBe("READY");
    expect(up).toHaveBeenCalledTimes(1);
  });

  it("サービスごとに分けてキャッシュする", async () => {
    vi.stubEnv("GEMINI_API_KEY", KEY);
    vi.stubEnv("GEMINI_MODEL_ID", "gemini-x");
    await checkLlmCached("openai", { now: 0, fetchImpl: models([{ id: "gpt-6-luna" }]) });
    const gemini = models([{ id: "models/gemini-x" }]);
    expect((await checkLlmCached("gemini", { now: 1, fetchImpl: gemini })).llm).toBe("READY");
    expect(gemini).toHaveBeenCalledTimes(1);
  });
});
