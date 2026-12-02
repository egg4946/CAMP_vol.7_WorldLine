import "server-only";
import { getAiGateway } from "./gateway";
import { LlmWorldLineAi } from "./llm";
import { MockWorldLineAi } from "./mock";
import type { WorldLineAi } from "./port";
import { aiProvider, type AiProvider } from "./config";

export { aiProvider, type AiProvider } from "./config";

const globalForAi = globalThis as unknown as { worldLineAi?: { provider: AiProvider; ai: WorldLineAi } };

/** APIの実装からAIを使うときは、必ずこれで取得する */
export function getWorldLineAi(): WorldLineAi {
  const provider = aiProvider();
  if (globalForAi.worldLineAi?.provider !== provider) {
    globalForAi.worldLineAi = {
      provider,
      ai: provider === "mock" ? new MockWorldLineAi() : new LlmWorldLineAi(getAiGateway(provider)),
    };
  }
  return globalForAi.worldLineAi.ai;
}
