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

export type AiConfig = ReturnType<typeof loadAiConfig>;

export function loadAiConfig() {
  const modelId = process.env.LM_STUDIO_MODEL_ID;
  if (!modelId) throw new Error("LM_STUDIO_MODEL_IDが設定されていません。");
  return {
    baseUrl: normalizeLocalBaseUrl(process.env.LM_STUDIO_BASE_URL),
    modelId,
    maxConcurrency: readPositiveInt("AI_MAX_CONCURRENCY", 1),
    maxQueue: readPositiveInt("AI_MAX_QUEUE", 8),
    /** Qwen3.5などの思考モード。速度とJSONの安定のため既定はオフ */
    enableThinking: process.env.AI_ENABLE_THINKING === "true",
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
