/**
 * 本物のLLM（LM Studio）を使うAI実装（AI_PROVIDER=lmstudio）。
 * 未実装のメソッドは呼ぶと INTERNAL_ERROR になる。実装したら、このコメントの一覧から消すこと。
 *   未実装: inferPersonaFacts / proposeWorldSetup / createInitialWorld / narrateTurn / proposeChoices
 */
import "server-only";
import type { ChoicesOutput, InitialWorldOutput, PersonaInferenceOutput, WorldSetupOutput } from "@/contracts/ai";
import { SimulationOutput } from "@/lib/engine/schema";
import { buildSimulationOutputSchema } from "@/lib/engine/simulation-schema";
import { buildSimulationPrompt } from "@/server/simulation/prompts";
import { getAiGateway, type AiGateway } from "./gateway";
import type { WorldLineAi } from "./port";

class NotImplementedError extends Error {
  constructor(method: string) {
    super(`LmStudioWorldLineAi.${method} は未実装です（AI_PROVIDER=mock なら動きます）`);
    this.name = "NotImplementedError";
  }
}

export class LmStudioWorldLineAi implements WorldLineAi {
  constructor(private readonly gateway: AiGateway = getAiGateway()) {}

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
