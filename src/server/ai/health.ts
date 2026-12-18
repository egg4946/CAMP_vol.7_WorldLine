/**
 * LLMの状態確認（GET /api/system/health）。
 * 見るのは「接続できるか」と「設定したモデルを使えるか」だけ。実際に生成できるかは確かめない
 * （生成はトークンを使うので、実機での確認は npm run try:simulation で行う）。
 *
 * - groq・gemini・openai：モデル一覧（/models）に設定したモデルがあるか。APIキーが無効なら UNAUTHORIZED
 *   （Gemini のOpenAI互換の一覧は ID が models/ 付きなので、外して比べる）
 * - lmstudio：OpenAI互換の /v1/models は未ロードのモデルも返すので、LM Studio 独自の /api/v0/models の state を使う
 */
import { z } from "zod";
import type { HealthResponse } from "@/contracts/schemas";
import { GEMINI_BASE_URL, GROQ_BASE_URL, OPENAI_BASE_URL, normalizeLocalBaseUrl, type LlmProvider } from "./config";

type Health = z.infer<typeof HealthResponse>;
type Status = Omit<Health, "aiProvider">;

const LmStudioModels = z.object({
  data: z.array(z.object({ id: z.string(), state: z.string().optional() })),
});
const CloudModels = z.object({ data: z.array(z.object({ id: z.string() })) });

const TIMEOUT_MS = 3000;

/** クラウドのサービスごとの、接続先と環境変数の名前 */
const CLOUD: Record<Exclude<LlmProvider, "lmstudio">, { baseUrl: string; keyEnv: string; modelEnv: string }> = {
  groq: { baseUrl: GROQ_BASE_URL, keyEnv: "GROQ_API_KEY", modelEnv: "GROQ_MODEL_ID" },
  gemini: { baseUrl: GEMINI_BASE_URL, keyEnv: "GEMINI_API_KEY", modelEnv: "GEMINI_MODEL_ID" },
  openai: { baseUrl: OPENAI_BASE_URL, keyEnv: "OPENAI_API_KEY", modelEnv: "OPENAI_MODEL_ID" },
};

export async function checkLlm(provider: LlmProvider, fetchImpl: typeof fetch = fetch): Promise<Status> {
  return provider === "lmstudio" ? checkLmStudio(fetchImpl) : checkCloud(CLOUD[provider], fetchImpl);
}

async function checkCloud(cloud: (typeof CLOUD)[keyof typeof CLOUD], fetchImpl: typeof fetch): Promise<Status> {
  const configuredModel = process.env[cloud.modelEnv]?.trim() || null;
  const result = (llm: Health["llm"], availableModels: string[] = []): Status => ({ llm, configuredModel, availableModels });
  const apiKey = process.env[cloud.keyEnv]?.trim();
  if (!apiKey || !configuredModel) return result("INVALID_CONFIGURATION");

  let response: Response;
  try {
    response = await fetchImpl(`${cloud.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
      redirect: "error",
    });
  } catch {
    return result("UNREACHABLE");
  }
  if (response.status === 401 || response.status === 403) return result("UNAUTHORIZED");
  if (!response.ok) return result("INVALID_RESPONSE");

  const parsed = CloudModels.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) return result("INVALID_RESPONSE");
  const ids = parsed.data.data.map((m) => m.id.replace(/^models\//, ""));
  return result(ids.includes(configuredModel) ? "READY" : "MODEL_NOT_FOUND", ids);
}

async function checkLmStudio(fetchImpl: typeof fetch): Promise<Status> {
  const configuredModel = process.env.LM_STUDIO_MODEL_ID?.trim() || null;
  const result = (llm: Health["llm"], availableModels: string[] = []): Status => ({ llm, configuredModel, availableModels });

  if (!configuredModel) return result("INVALID_CONFIGURATION");
  let baseUrl: string;
  try {
    baseUrl = normalizeLocalBaseUrl(process.env.LM_STUDIO_BASE_URL);
  } catch {
    return result("INVALID_CONFIGURATION");
  }

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/api/v0/models`, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store", redirect: "error" });
  } catch {
    return result("UNREACHABLE");
  }
  if (!response.ok) return result("INVALID_RESPONSE");

  const parsed = LmStudioModels.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) return result("INVALID_RESPONSE");

  const models = parsed.data.data;
  const loaded = models.filter((m) => m.state === "loaded").map((m) => m.id);
  if (!models.some((m) => m.id === configuredModel)) return result("MODEL_NOT_FOUND", loaded);
  return result(loaded.includes(configuredModel) ? "READY" : "MODEL_NOT_LOADED", loaded);
}
