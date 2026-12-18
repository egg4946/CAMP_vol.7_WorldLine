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

export const AI_PROVIDERS = ["groq", "gemini", "openai", "lmstudio", "mock"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export type LlmProvider = Exclude<AiProvider, "mock">;

/** 環境変数 AI_PROVIDER（未設定なら groq） */
export function aiProvider(): AiProvider {
  const value = process.env.AI_PROVIDER?.trim() || "groq";
  const found = AI_PROVIDERS.find((p) => p === value);
  if (!found) {
    throw new Error(`AI_PROVIDERには ${AI_PROVIDERS.join("・")} のどれかを設定してください（現在: ${value}）`);
  }
  return found;
}

/**
 * Groqの接続先（OpenAI互換API）。ユーザーの入力を送る先なので、環境変数では変えられないようにコードに固定する。
 */
export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

/** Google の Gemini API の OpenAI互換の接続先。ユーザーの入力を送る先なので、コードに固定する */
export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";

/** OpenAI の API の接続先。ユーザーの入力を送る先なので、コードに固定する */
export const OPENAI_BASE_URL = "https://api.openai.com/v1";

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
  if (provider === "gemini") {
    return { provider, baseUrl: GEMINI_BASE_URL, apiKey: required("GEMINI_API_KEY"), modelId: required("GEMINI_MODEL_ID") };
  }
  if (provider === "openai") {
    return { provider, baseUrl: OPENAI_BASE_URL, apiKey: required("OPENAI_API_KEY"), modelId: required("OPENAI_MODEL_ID") };
  }
  return {
    provider,
    baseUrl: `${normalizeLocalBaseUrl(process.env.LM_STUDIO_BASE_URL)}/v1`,
    apiKey: null,
    modelId: required("LM_STUDIO_MODEL_ID"),
  };
}

/**
 * サービスごとの「送り方」の違い。違いはここで決め、chat-completions.ts と gateway.ts はこれに従うだけにする。
 */
export type RequestProfile = {
  /** null も取れる文字列の列挙を、type 配列＋null入りの enum にする（Groqの不具合よけ）か、anyOf のまま送るか */
  nullableEnum: "typeArray" | "anyOf";
  /** temperature を送るか（Gemini 3.8 は移行ガイドで削除を指示。Luna は比較の条件をそろえるため送らない） */
  sendTemperature: boolean;
  /** 出力の上限の名前（OpenAIの推論モデルは max_completion_tokens。見える出力と推論の合計の上限） */
  maxTokensField: "max_tokens" | "max_completion_tokens";
  /** ストリーミングで使用量を受け取る方法 */
  streamUsage: "x_groq" | "stream_options" | "none";
  /** store: false を明示するか（OpenAI。プロジェクトの設定に頼らず、応答を保存させない） */
  storeFalse: boolean;
};

export const REQUEST_PROFILES: Record<LlmProvider, RequestProfile> = {
  groq: { nullableEnum: "typeArray", sendTemperature: true, maxTokensField: "max_tokens", streamUsage: "x_groq", storeFalse: false },
  lmstudio: { nullableEnum: "typeArray", sendTemperature: true, maxTokensField: "max_tokens", streamUsage: "none", storeFalse: false },
  gemini: { nullableEnum: "anyOf", sendTemperature: false, maxTokensField: "max_tokens", streamUsage: "stream_options", storeFalse: false },
  openai: { nullableEnum: "anyOf", sendTemperature: false, maxTokensField: "max_completion_tokens", streamUsage: "stream_options", storeFalse: true },
};

/** 推論の量（考える量）の環境変数。値はモデルごとに違うので、サービスごとに分ける。LM Studio には送らない */
const REASONING_EFFORT_ENV: Record<LlmProvider, string | null> = {
  groq: "AI_REASONING_EFFORT",
  gemini: "GEMINI_REASONING_EFFORT",
  openai: "OPENAI_REASONING_EFFORT",
  lmstudio: null,
};

export type AiConfig = ReturnType<typeof loadAiConfig>;

function reasoningEffortOf(provider: LlmProvider): string | null {
  const name = REASONING_EFFORT_ENV[provider];
  return name ? process.env[name]?.trim() || null : null;
}

export function loadAiConfig(provider: AiProvider = aiProvider()) {
  if (provider === "mock") throw new Error("AI_PROVIDER=mock ではLLMの設定を読み込みません。");
  const endpoint = loadEndpoint(provider);
  const strictRaw = process.env.AI_STRUCTURED_STRICT?.trim();
  if (strictRaw && strictRaw !== "true" && strictRaw !== "false") {
    throw new Error("AI_STRUCTURED_STRICTには true か false を設定してください。");
  }
  return {
    endpoint,
    /** 構造化出力で strict（スキーマを強制する生成）を使うか。既定は lmstudio=false、それ以外（クラウド）=true */
    strictSchema: strictRaw ? strictRaw !== "false" : provider !== "lmstudio",
    /** サービスごとの送り方 */
    request: REQUEST_PROFILES[provider],
    /** 推論モデルの考える量（gpt-oss・Gemini・Luna なら low / medium / high）。未設定なら送らない */
    // 環境変数はサービスごとに分ける。LM Studio（Qwenなど）に送ると失敗しうるので、LM Studio には送らない
    reasoningEffort: reasoningEffortOf(provider),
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
