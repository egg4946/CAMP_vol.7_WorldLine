import { afterEach, describe, expect, it, vi } from "vitest";
import { GEMINI_BASE_URL, GROQ_BASE_URL, OPENAI_BASE_URL, aiProvider, loadAiConfig } from "./config";

const KEY = "gsk_test_secret_value";

function groqEnv(overrides: Record<string, string | undefined> = {}) {
  vi.stubEnv("GROQ_API_KEY", KEY);
  vi.stubEnv("GROQ_MODEL_ID", "openai/gpt-oss-120b");
  for (const [name, value] of Object.entries(overrides)) vi.stubEnv(name, value);
}

afterEach(() => vi.unstubAllEnvs());

describe("loadAiConfig: groq", () => {
  it("GROQ_API_KEY が無いと失敗する", () => {
    groqEnv({ GROQ_API_KEY: "" });
    expect(() => loadAiConfig("groq")).toThrow("GROQ_API_KEYが設定されていません。");
  });

  it("GROQ_MODEL_ID が無いと失敗する", () => {
    groqEnv({ GROQ_MODEL_ID: "" });
    expect(() => loadAiConfig("groq")).toThrow("GROQ_MODEL_IDが設定されていません。");
  });

  it("接続先は常に GROQ_BASE_URL（LM_STUDIO_BASE_URL などを設定しても変わらない）", () => {
    groqEnv({ LM_STUDIO_BASE_URL: "http://127.0.0.1:9999", GROQ_BASE_URL: "https://evil.example.com" });
    const config = loadAiConfig("groq");
    expect(config.endpoint).toEqual({ provider: "groq", baseUrl: GROQ_BASE_URL, apiKey: KEY, modelId: "openai/gpt-oss-120b" });
    expect(GROQ_BASE_URL).toBe("https://api.groq.com/openai/v1");
  });

  it("strictSchema の既定は true、AI_STRUCTURED_STRICT=false で false", () => {
    groqEnv();
    expect(loadAiConfig("groq").strictSchema).toBe(true);
    vi.stubEnv("AI_STRUCTURED_STRICT", "false");
    expect(loadAiConfig("groq").strictSchema).toBe(false);
  });

  it("AI_REASONING_EFFORT は未設定なら null、設定すればその値", () => {
    groqEnv();
    expect(loadAiConfig("groq").reasoningEffort).toBeNull();
    vi.stubEnv("AI_REASONING_EFFORT", "low");
    expect(loadAiConfig("groq").reasoningEffort).toBe("low");
  });
});

describe("loadAiConfig: 推論の量と strict の設定", () => {
  it("AI_REASONING_EFFORT は groq だけに効き、lmstudio では送らない（展示当日に AI_PROVIDER だけ変えても安全）", () => {
    vi.stubEnv("AI_REASONING_EFFORT", "low");
    groqEnv();
    expect(loadAiConfig("groq").reasoningEffort).toBe("low");
    vi.stubEnv("LM_STUDIO_MODEL_ID", "qwen");
    expect(loadAiConfig("lmstudio").reasoningEffort).toBeNull();
  });

  it("AI_STRUCTURED_STRICT は true / false だけ。それ以外は設定エラー", () => {
    groqEnv();
    vi.stubEnv("AI_STRUCTURED_STRICT", "true");
    expect(loadAiConfig("groq").strictSchema).toBe(true);
    for (const bad of ["0", "no", "False"]) {
      vi.stubEnv("AI_STRUCTURED_STRICT", bad);
      expect(() => loadAiConfig("groq"), bad).toThrow("AI_STRUCTURED_STRICT");
    }
  });
});

describe("loadAiConfig: lmstudio", () => {
  it("接続先は http://127.0.0.1:1234/v1、APIキーは null", () => {
    vi.stubEnv("LM_STUDIO_BASE_URL", "http://127.0.0.1:1234");
    vi.stubEnv("LM_STUDIO_MODEL_ID", "qwen");
    vi.stubEnv("GROQ_API_KEY", KEY);
    expect(loadAiConfig("lmstudio").endpoint).toEqual({
      provider: "lmstudio",
      baseUrl: "http://127.0.0.1:1234/v1",
      apiKey: null,
      modelId: "qwen",
    });
  });

  it("127.0.0.1 以外の接続先は今どおり拒否する", () => {
    vi.stubEnv("LM_STUDIO_BASE_URL", "http://192.168.0.5:1234");
    vi.stubEnv("LM_STUDIO_MODEL_ID", "qwen");
    expect(() => loadAiConfig("lmstudio")).toThrow("127.0.0.1");
  });

  it("strictSchema の既定は false", () => {
    vi.stubEnv("LM_STUDIO_MODEL_ID", "qwen");
    expect(loadAiConfig("lmstudio").strictSchema).toBe(false);
  });
});

describe("loadAiConfig: gemini", () => {
  function geminiEnv(overrides: Record<string, string | undefined> = {}) {
    vi.stubEnv("GEMINI_API_KEY", KEY);
    vi.stubEnv("GEMINI_MODEL_ID", "gemini-3.8-flash");
    for (const [name, value] of Object.entries(overrides)) vi.stubEnv(name, value);
  }

  it("接続先は常に GEMINI_BASE_URL", () => {
    geminiEnv({ GEMINI_BASE_URL: "https://evil.example.com" });
    expect(loadAiConfig("gemini").endpoint).toEqual({ provider: "gemini", baseUrl: GEMINI_BASE_URL, apiKey: KEY, modelId: "gemini-3.8-flash" });
    expect(GEMINI_BASE_URL).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
  });

  it("GEMINI_API_KEY・GEMINI_MODEL_ID が無いと失敗する", () => {
    geminiEnv({ GEMINI_API_KEY: "" });
    expect(() => loadAiConfig("gemini")).toThrow("GEMINI_API_KEYが設定されていません。");
    geminiEnv({ GEMINI_MODEL_ID: "" });
    expect(() => loadAiConfig("gemini")).toThrow("GEMINI_MODEL_IDが設定されていません。");
  });

  it("送り方：null を含む列挙は anyOf のまま、temperature を送らない、max_tokens、使用量は stream_options、store は送らない", () => {
    geminiEnv();
    const config = loadAiConfig("gemini");
    expect(config.request).toEqual({
      nullableEnum: "anyOf",
      sendTemperature: false,
      maxTokensField: "max_tokens",
      streamUsage: "stream_options",
      storeFalse: false,
    });
    expect(config.strictSchema).toBe(true);
  });

  it("推論の量は GEMINI_REASONING_EFFORT だけを使う（AI_REASONING_EFFORT は使わない）", () => {
    geminiEnv({ AI_REASONING_EFFORT: "high" });
    expect(loadAiConfig("gemini").reasoningEffort).toBeNull();
    vi.stubEnv("GEMINI_REASONING_EFFORT", "low");
    expect(loadAiConfig("gemini").reasoningEffort).toBe("low");
  });
});

describe("loadAiConfig: openai", () => {
  function openaiEnv(overrides: Record<string, string | undefined> = {}) {
    vi.stubEnv("OPENAI_API_KEY", KEY);
    vi.stubEnv("OPENAI_MODEL_ID", "gpt-6-luna");
    for (const [name, value] of Object.entries(overrides)) vi.stubEnv(name, value);
  }

  it("接続先は常に OPENAI_BASE_URL", () => {
    openaiEnv({ OPENAI_BASE_URL: "https://evil.example.com" });
    expect(loadAiConfig("openai").endpoint).toEqual({ provider: "openai", baseUrl: OPENAI_BASE_URL, apiKey: KEY, modelId: "gpt-6-luna" });
    expect(OPENAI_BASE_URL).toBe("https://api.openai.com/v1");
  });

  it("OPENAI_API_KEY・OPENAI_MODEL_ID が無いと失敗する", () => {
    openaiEnv({ OPENAI_API_KEY: "" });
    expect(() => loadAiConfig("openai")).toThrow("OPENAI_API_KEYが設定されていません。");
    openaiEnv({ OPENAI_MODEL_ID: "" });
    expect(() => loadAiConfig("openai")).toThrow("OPENAI_MODEL_IDが設定されていません。");
  });

  it("送り方：temperature を送らない、max_completion_tokens、使用量は stream_options、store: false を送る", () => {
    openaiEnv();
    const config = loadAiConfig("openai");
    expect(config.request).toEqual({
      nullableEnum: "anyOf",
      sendTemperature: false,
      maxTokensField: "max_completion_tokens",
      streamUsage: "stream_options",
      storeFalse: true,
    });
    expect(config.strictSchema).toBe(true);
  });

  it("推論の量は OPENAI_REASONING_EFFORT だけを使う", () => {
    openaiEnv({ AI_REASONING_EFFORT: "high" });
    expect(loadAiConfig("openai").reasoningEffort).toBeNull();
    vi.stubEnv("OPENAI_REASONING_EFFORT", "low");
    expect(loadAiConfig("openai").reasoningEffort).toBe("low");
  });
});

describe("loadAiConfig: groq と lmstudio の送り方は今のまま", () => {
  it("groq", () => {
    groqEnv();
    expect(loadAiConfig("groq").request).toEqual({
      nullableEnum: "typeArray",
      sendTemperature: true,
      maxTokensField: "max_tokens",
      streamUsage: "x_groq",
      storeFalse: false,
    });
  });

  it("lmstudio", () => {
    vi.stubEnv("LM_STUDIO_MODEL_ID", "qwen");
    expect(loadAiConfig("lmstudio").request).toEqual({
      nullableEnum: "typeArray",
      sendTemperature: true,
      maxTokensField: "max_tokens",
      streamUsage: "none",
      storeFalse: false,
    });
  });
});

describe("aiProvider", () => {
  it("未設定なら groq", () => {
    vi.stubEnv("AI_PROVIDER", "");
    expect(aiProvider()).toBe("groq");
  });

  it("groq・gemini・openai・lmstudio・mock 以外は失敗する", () => {
    vi.stubEnv("AI_PROVIDER", "foo");
    expect(() => aiProvider()).toThrow("AI_PROVIDERには groq・gemini・openai・lmstudio・mock のどれかを設定してください");
  });

  it("gemini と openai を受け付ける", () => {
    vi.stubEnv("AI_PROVIDER", "gemini");
    expect(aiProvider()).toBe("gemini");
    vi.stubEnv("AI_PROVIDER", "openai");
    expect(aiProvider()).toBe("openai");
  });
});

describe("エラーメッセージにAPIキーを出さない", () => {
  it("設定の誤りで失敗しても、メッセージにキーが含まれない", () => {
    groqEnv({ GROQ_MODEL_ID: "" });
    try {
      loadAiConfig("groq");
    } catch (error) {
      expect(String(error)).not.toContain(KEY);
    }
  });
});
