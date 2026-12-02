/**
 * 本物のLLMを使うAI実装（AI_PROVIDER=groq / lmstudio。どちらもOpenAI互換APIで、違いは接続先の設定だけ）。
 * 未実装のメソッドは呼ぶと INTERNAL_ERROR になる。実装したら、このコメントの一覧から消すこと。
 *   未実装: inferPersonaFacts / proposeWorldSetup / createInitialWorld / narrateTurn / proposeChoices
 */
import "server-only";
import type { ChoicesOutput, InitialWorldOutput, PersonaInferenceOutput, WorldSetupOutput } from "@/contracts/ai";
import { SimulationOutput } from "@/lib/engine/schema";
import { buildSimulationOutputSchema } from "@/lib/engine/simulation-schema";
import { buildSimulationPrompt } from "@/server/simulation/prompts";
import type { AiGateway } from "./gateway";
import type { WorldLineAi } from "./port";

class NotImplementedError extends Error {
  constructor(method: string) {
    super(`LlmWorldLineAi.${method} は未実装です（AI_PROVIDER=mock なら動きます）`);
    this.name = "NotImplementedError";
  }
}

export class LlmWorldLineAi implements WorldLineAi {
  constructor(private readonly gateway: AiGateway) {}

  async inferPersonaFacts(): Promise<PersonaInferenceOutput> {
    throw new NotImplementedError("inferPersonaFacts");
  }

  async proposeWorldSetup(): Promise<WorldSetupOutput> {
    throw new NotImplementedError("proposeWorldSetup");
  }

  async createInitialWorld(): Promise<InitialWorldOutput> {
    throw new NotImplementedError("createInitialWorld");
  }

  async proposeEvents({ persona, state, signal }: Parameters<WorldLineAi["proposeEvents"]>[0]): Promise<SimulationOutput> {
    const output = await this.gateway.generateStructured(
      buildSimulationPrompt(state, persona),
      buildSimulationOutputSchema(state, persona),
      { signal },
    );
    return SimulationOutput.parse(output);
  }

  async *narrateTurn(): AsyncGenerator<string> {
    throw new NotImplementedError("narrateTurn");
  }

  async proposeChoices(): Promise<ChoicesOutput> {
    throw new NotImplementedError("proposeChoices");
  }
}
