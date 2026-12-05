/**
 * 本物のLLMを使うAI実装（AI_PROVIDER=groq / lmstudio。どちらもOpenAI互換APIで、違いは接続先の設定だけ）。
 */
import "server-only";
import { ChoicesOutput, InitialWorldOutput, PersonaInferenceOutput, WorldSetupOutput } from "@/contracts/ai";
import { buildChoicesOutputSchema, buildInterpretationSchema } from "@/lib/engine/action-schema";
import { ActionInterpretation, SimulationOutput } from "@/lib/engine/schema";
import { buildInitialWorldSchema, sanitizeInitialWorld } from "@/lib/engine/initial-world-schema";
import { buildSimulationOutputSchema } from "@/lib/engine/simulation-schema";
import {
  buildChoicesPrompt,
  buildInitialWorldPrompt,
  buildInterpretActionPrompt,
  buildNarrationPrompt,
  buildPersonaInferencePrompt,
  buildWorldEventPrompt,
  buildWorldSetupPrompt,
} from "@/server/simulation/prompts";
import type { AiGateway } from "./gateway";
import type { WorldLineAi } from "./port";

export class LlmWorldLineAi implements WorldLineAi {
  constructor(private readonly gateway: AiGateway) {}

  async inferPersonaFacts({ persona, signal }: Parameters<WorldLineAi["inferPersonaFacts"]>[0]): Promise<PersonaInferenceOutput> {
    const output = await this.gateway.generateStructured(buildPersonaInferencePrompt(persona), PersonaInferenceOutput, { signal });
    // すでにある項目（本人が否定したものを含む）と同じ内容は、もう一度は出さない
    const known = new Set(persona.facts.map((f) => f.content.trim()));
    return PersonaInferenceOutput.parse({ facts: output.facts.filter((f) => !known.has(f.content.trim())) });
  }

  async proposeWorldSetup({ persona, premise, signal }: Parameters<WorldLineAi["proposeWorldSetup"]>[0]): Promise<WorldSetupOutput> {
    const output = await this.gateway.generateStructured(buildWorldSetupPrompt({ persona, premise }), WorldSetupOutput, { signal });
    return WorldSetupOutput.parse(output);
  }

  async createInitialWorld({ signal, ...input }: Parameters<WorldLineAi["createInitialWorld"]>[0]): Promise<InitialWorldOutput> {
    const output = await this.gateway.generateStructured(buildInitialWorldPrompt(input), buildInitialWorldSchema(input.persona), { signal });
    // AIが作らなかった枠を指す参照を直してから、契約の形に通す（設計書 2026-12-05 5.1）
    return InitialWorldOutput.parse(sanitizeInitialWorld(output, input.persona));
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
