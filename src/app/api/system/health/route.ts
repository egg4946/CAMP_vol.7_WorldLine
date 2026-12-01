import type { z } from "zod";
import { endpoints } from "@/contracts/endpoints";
import type { HealthResponse } from "@/contracts/schemas";
import { normalizeLocalBaseUrl } from "@/server/ai/config";
import { aiProvider } from "@/server/ai/provider";
import { route } from "@/server/http/route";

type Health = z.infer<typeof HealthResponse>;

/** LM Studioの接続状態とロード済みモデルを返す（デモ前の確認用） */
export const GET = route(endpoints.getHealth, async (): Promise<Health> => {
  const provider = aiProvider();
  const configuredModel = process.env.LM_STUDIO_MODEL_ID ?? null;
  const result = (lmStudio: Health["lmStudio"], availableModels: string[] = []): Health => ({
    aiProvider: provider,
    lmStudio,
    configuredModel,
    availableModels,
  });

  if (provider === "mock") return result("NOT_USED");

  let baseUrl: string;
  try {
    baseUrl = normalizeLocalBaseUrl(process.env.LM_STUDIO_BASE_URL);
  } catch {
    return result("INVALID_CONFIGURATION");
  }

  try {
    const res = await fetch(`${baseUrl}/v1/models`, {
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
      redirect: "error",
    });
    if (!res.ok) return result("INVALID_RESPONSE");
    const body = (await res.json()) as { data?: Array<{ id?: unknown }> };
    const models = (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string");
    return result(configuredModel && models.includes(configuredModel) ? "CONNECTED" : "MODEL_NOT_FOUND", models);
  } catch {
    return result("UNREACHABLE");
  }
});
