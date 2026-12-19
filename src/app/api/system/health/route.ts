import { endpoints } from "@/contracts/endpoints";
import { checkLlmCached, forPublic } from "@/server/ai/health";
import { aiProvider } from "@/server/ai/provider";
import { route } from "@/server/http/route";

/**
 * AIの接続状態（接続とモデルを使えるかだけ。実際に生成できるかは確かめない）。
 * 接続の確認だけを少しのあいだ覚えておき、aiProvider は毎回今の設定を返す。本番ではモデルの一覧を返さない
 */
export const GET = route(endpoints.getHealth, async () => {
  const provider = aiProvider();
  if (provider === "mock") {
    return { aiProvider: provider, llm: "NOT_USED" as const, configuredModel: null, availableModels: [] };
  }
  return { aiProvider: provider, ...forPublic(await checkLlmCached(provider), process.env.NODE_ENV) };
});
