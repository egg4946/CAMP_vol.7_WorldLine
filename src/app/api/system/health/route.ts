import { endpoints } from "@/contracts/endpoints";
import { checkLmStudio } from "@/server/ai/health";
import { aiProvider } from "@/server/ai/provider";
import { route } from "@/server/http/route";

/** AIの接続状態（接続とモデルのロード状態だけ。実際に生成できるかは確かめない） */
export const GET = route(endpoints.getHealth, async () => {
  const provider = aiProvider();
  if (provider === "mock") {
    return { aiProvider: provider, lmStudio: "NOT_USED" as const, configuredModel: process.env.LM_STUDIO_MODEL_ID ?? null, loadedModels: [] };
  }
  const status = await checkLmStudio({ baseUrl: process.env.LM_STUDIO_BASE_URL, modelId: process.env.LM_STUDIO_MODEL_ID });
  return { aiProvider: provider, ...status };
});
