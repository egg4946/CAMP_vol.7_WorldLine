import "server-only";
import { LmStudioWorldLineAi } from "./lmstudio";
import { MockWorldLineAi } from "./mock";
import type { WorldLineAi } from "./port";

export type AiProvider = "lmstudio" | "mock";

/** 環境変数 AI_PROVIDER（未設定なら lmstudio） */
export function aiProvider(): AiProvider {
  const value = process.env.AI_PROVIDER?.trim() || "lmstudio";
  if (value !== "lmstudio" && value !== "mock") {
    throw new Error(`AI_PROVIDERには lmstudio か mock を設定してください（現在: ${value}）`);
  }
  return value;
}

const globalForAi = globalThis as unknown as { worldLineAi?: { provider: AiProvider; ai: WorldLineAi } };

/** APIの実装からAIを使うときは、必ずこれで取得する */
export function getWorldLineAi(): WorldLineAi {
  const provider = aiProvider();
  if (globalForAi.worldLineAi?.provider !== provider) {
    globalForAi.worldLineAi = {
      provider,
      ai: provider === "mock" ? new MockWorldLineAi() : new LmStudioWorldLineAi(),
    };
  }
  return globalForAi.worldLineAi.ai;
}
