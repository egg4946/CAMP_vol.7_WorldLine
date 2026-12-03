const DEFAULT_BASE_URL = "http://127.0.0.1:1234";

/**
 * LM Studioは同じPCの127.0.0.1だけを許可する（Polarisと同じ方針）。
 * 外部に公開したLM Studioへ誤って接続しないための安全策。
 */
export function normalizeLocalBaseUrl(raw: string | undefined): string {
  const value = raw?.trim() || DEFAULT_BASE_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("LM_STUDIO_BASE_URLにはhttp://127.0.0.1:<port>を設定してください。");
  }
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.username !== "" ||
    url.password !== "" ||
    (url.pathname !== "/" && url.pathname !== "") ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new Error("LM_STUDIO_BASE_URLはhttp://127.0.0.1:<port>だけ使用できます。");
  }
  return url.origin;
}

function readNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`${name}には数値を設定してください。`);
  return value;
}

function readPositiveInt(name: string, fallback: number): number {
  const value = Math.trunc(readNumber(name, fallback));
  if (value < 1) throw new Error(`${name}には1以上の整数を設定してください。`);
  return value;
}

export type AiProvider = "groq" | "lmstudio" | "mock";
export type LlmProvider = Exclude<AiProvider, "mock">;

/** 環境変数 AI_PROVIDER（未設定なら groq） */
export function aiProvider(): AiProvider {
  const value = process.env.AI_PROVIDER?.trim() || "groq";
  if (value !== "groq" && value !== "lmstudio" && value !== "mock") {
    throw new Error(`AI_PROVIDERには groq・lmstudio・mock のどれかを設定してください（現在: ${value}）`);
  }
  return value;
}

/**
 * Groqの接続先（OpenAI互換API）。ユーザーの入力を送る先なので、環境変数では変えられないようにコードに固定する。
 */
export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

/** OpenAI互換APIの接続先。baseUrl は /chat/completions などの根元 */
export type LlmEndpoint = { provider: LlmProvider; baseUrl: string; apiKey: string | null; modelId: string };

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name}が設定されていません。`);
  return value;
}

function loadEndpoint(provider: LlmProvider): LlmEndpoint {
  if (provider === "groq") {
    return { provider, baseUrl: GROQ_BASE_URL, apiKey: required("GROQ_API_KEY"), modelId: required("GROQ_MODEL_ID") };
  }
  return {
    provider,
    baseUrl: `${normalizeLocalBaseUrl(process.env.LM_STUDIO_BASE_URL)}/v1`,
    apiKey: null,
    modelId: required("LM_STUDIO_MODEL_ID"),
  };
}

export type AiConfig = ReturnType<typeof loadAiConfig>;

export function loadAiConfig(provider: AiProvider = aiProvider()) {
  if (provider === "mock") throw new Error("AI_PROVIDER=mock ではLLMの設定を読み込みません。");
  const endpoint = loadEndpoint(provider);
  const strictRaw = process.env.AI_STRUCTURED_STRICT?.trim();
  if (strictRaw && strictRaw !== "true" && strictRaw !== "false") {
    throw new Error("AI_STRUCTURED_STRICTには true か false を設定してください。");
  }
  return {
    endpoint,
    /** 構造化出力で strict（スキーマを強制する生成）を使うか。既定は groq=true / lmstudio=false */
    strictSchema: strictRaw ? strictRaw !== "false" : provider === "groq",
    /** 推論モデルの考える量（gpt-ossなら low / medium / high）。未設定なら送らない */
    // Groqだけに送る。値はモデルごとに違い、LM Studio（Qwenなど）に送ると失敗しうるので、展示当日に AI_PROVIDER だけ変えても安全なようにする
    reasoningEffort: provider === "groq" ? process.env.AI_REASONING_EFFORT?.trim() || null : null,
    maxConcurrency: readPositiveInt("AI_MAX_CONCURRENCY", 1),
    maxQueue: readPositiveInt("AI_MAX_QUEUE", 8),
    structured: {
      temperature: readNumber("AI_STRUCTURED_TEMPERATURE", 0.7),
      maxTokens: readPositiveInt("AI_STRUCTURED_MAX_TOKENS", 4096),
      timeoutMs: readPositiveInt("AI_STRUCTURED_TIMEOUT_MS", 120_000),
      repairAttempts: Math.max(0, Math.trunc(readNumber("AI_JSON_REPAIR_MAX_ATTEMPTS", 1))),
    },
    narrative: {
      temperature: readNumber("AI_NARRATIVE_TEMPERATURE", 0.8),
      maxTokens: readPositiveInt("AI_NARRATIVE_MAX_TOKENS", 1500),
      timeoutMs: readPositiveInt("AI_NARRATIVE_TIMEOUT_MS", 120_000),
    },
  };
}
