import { endpoints } from "@/contracts/endpoints";
import { checkLlm } from "@/server/ai/health";
import { aiProvider } from "@/server/ai/provider";
import { route } from "@/server/http/route";

/** AIの接続状態（接続とモデルを使えるかだけ。実際に生成できるかは確かめない） */
export const GET = route(endpoints.getHealth, async () => {
  const provider = aiProvider();
  if (provider === "mock") {
    return { aiProvider: provider, llm: "NOT_USED" as const, configuredModel: null, availableModels: [] };
  }
  return { aiProvider: provider, ...(await checkLlm(provider)) };
});
