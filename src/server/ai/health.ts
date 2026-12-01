/**
 * LM Studio の状態確認（GET /api/system/health）。
 * 見るのは「接続できるか」と「設定したモデルがロード済みか」だけ。実際に生成できるかは確かめない
 * （実機での生成の確認は npm run try:simulation）。
 *
 * OpenAI互換の /v1/models は未ロードのモデルも返すので、LM Studio 独自の /api/v0/models の state を使う。
 */
import { z } from "zod";
import type { HealthResponse } from "@/contracts/schemas";
import { normalizeLocalBaseUrl } from "./config";

type Health = z.infer<typeof HealthResponse>;

const ModelsResponse = z.object({
  data: z.array(z.object({ id: z.string(), state: z.string().optional() })),
});

export async function checkLmStudio(
  env: { baseUrl: string | undefined; modelId: string | undefined },
  fetchImpl: typeof fetch = fetch,
): Promise<Omit<Health, "aiProvider">> {
  const configuredModel = env.modelId ?? null;
  const result = (lmStudio: Health["lmStudio"], loadedModels: string[] = []) => ({ lmStudio, configuredModel, loadedModels });

  let baseUrl: string;
  try {
    baseUrl = normalizeLocalBaseUrl(env.baseUrl);
  } catch {
    return result("INVALID_CONFIGURATION");
  }

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/api/v0/models`, { signal: AbortSignal.timeout(3000), cache: "no-store", redirect: "error" });
  } catch {
    return result("UNREACHABLE");
  }
  if (!response.ok) return result("INVALID_RESPONSE");

  const parsed = ModelsResponse.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) return result("INVALID_RESPONSE");

  const models = parsed.data.data;
  const loaded = models.filter((m) => m.state === "loaded").map((m) => m.id);
  if (!configuredModel || !models.some((m) => m.id === configuredModel)) return result("MODEL_NOT_FOUND", loaded);
  return result(loaded.includes(configuredModel) ? "MODEL_LOADED" : "MODEL_NOT_LOADED", loaded);
}
