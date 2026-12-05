/**
 * 本物のLLMを使うAI実装（AI_PROVIDER=groq / lmstudio。どちらもOpenAI互換APIで、違いは接続先の設定だけ）。
 * 未実装のメソッドは呼ぶと INTERNAL_ERROR になる。実装したら、このコメントの一覧から消すこと。
 *   未実装: inferPersonaFacts / proposeWorldSetup / createInitialWorld
 */
import "server-only";
import { ChoicesOutput, type InitialWorldOutput, type PersonaInferenceOutput, type WorldSetupOutput } from "@/contracts/ai";
import { buildChoicesOutputSchema, buildInterpretationSchema } from "@/lib/engine/action-schema";
import { ActionInterpretation, SimulationOutput } from "@/lib/engine/schema";
import { buildSimulationOutputSchema } from "@/lib/engine/simulation-schema";
import { buildChoicesPrompt, buildInterpretActionPrompt, buildNarrationPrompt, buildWorldEventPrompt } from "@/server/simulation/prompts";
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

  async interpretAction({ state, text, signal }: Parameters<WorldLineAi["interpretAction"]>[0]): Promise<ActionInterpretation> {
    const output = await this.gateway.generateStructured(buildInterpretActionPrompt(state, text), buildInterpretationSchema(state), { signal });
    return ActionInterpretation.parse(output);
  }

  async proposeEvents({ signal, ...input }: Parameters<WorldLineAi["proposeEvents"]>[0]): Promise<SimulationOutput> {
    const output = await this.gateway.generateStructured(
      buildWorldEventPrompt(input),
      buildSimulationOutputSchema(input.state, input.persona, { seed: input.seed }),
      { signal },
    );
    return SimulationOutput.parse(output);
  }

  async *narrateTurn({ signal, ...input }: Parameters<WorldLineAi["narrateTurn"]>[0]): AsyncGenerator<string> {
    yield* this.gateway.streamText(buildNarrationPrompt(input), { signal });
  }

  async proposeChoices({ state, persona, narrative, signal }: Parameters<WorldLineAi["proposeChoices"]>[0]): Promise<ChoicesOutput> {
    const output = await this.gateway.generateStructured(buildChoicesPrompt({ state, persona, narrative }), buildChoicesOutputSchema(state), { signal });
    return ChoicesOutput.parse(output);
  }
}
