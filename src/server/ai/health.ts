/**
 * LLMの状態確認（GET /api/system/health）。
 * 見るのは「接続できるか」と「設定したモデルを使えるか」だけ。実際に生成できるかは確かめない
 * （生成はトークンを使うので、実機での確認は npm run try:simulation で行う）。
 *
 * - groq：モデル一覧（/models）に設定したモデルがあるか。APIキーが無効なら UNAUTHORIZED
 * - lmstudio：OpenAI互換の /v1/models は未ロードのモデルも返すので、LM Studio 独自の /api/v0/models の state を使う
 */
import { z } from "zod";
import type { HealthResponse } from "@/contracts/schemas";
import { GROQ_BASE_URL, normalizeLocalBaseUrl, type LlmProvider } from "./config";

type Health = z.infer<typeof HealthResponse>;
type Status = Omit<Health, "aiProvider">;

const LmStudioModels = z.object({
  data: z.array(z.object({ id: z.string(), state: z.string().optional() })),
});
const GroqModels = z.object({ data: z.array(z.object({ id: z.string() })) });

const TIMEOUT_MS = 3000;

export async function checkLlm(provider: LlmProvider, fetchImpl: typeof fetch = fetch): Promise<Status> {
  return provider === "groq" ? checkGroq(fetchImpl) : checkLmStudio(fetchImpl);
}

async function checkGroq(fetchImpl: typeof fetch): Promise<Status> {
  const configuredModel = process.env.GROQ_MODEL_ID?.trim() || null;
  const result = (llm: Health["llm"], availableModels: string[] = []): Status => ({ llm, configuredModel, availableModels });
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey || !configuredModel) return result("INVALID_CONFIGURATION");

  let response: Response;
  try {
    response = await fetchImpl(`${GROQ_BASE_URL}/models`, {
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

  const parsed = GroqModels.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) return result("INVALID_RESPONSE");
  const ids = parsed.data.data.map((m) => m.id);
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
