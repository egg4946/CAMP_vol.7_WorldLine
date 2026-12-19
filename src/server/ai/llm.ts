/**
 * 本物のLLMを使うAI実装（AI_PROVIDER=groq / lmstudio。どちらもOpenAI互換APIで、違いは接続先の設定だけ）。
 */
import "server-only";
import { z } from "zod";
import { CastChangeOutput, ChoicesOutput, InitialWorldOutput, PersonaInferenceOutput, WorldSetupOutput } from "@/contracts/ai";
import { CreateWorldRequest, SetupAnswer, WorldRuleDraft } from "@/contracts/schemas";
import { buildChoicesOutputSchema, buildInterpretationSchema } from "@/lib/engine/action-schema";
import { buildCastChangeSchema } from "@/lib/engine/cast";
import { ActionInterpretation, SimulationOutput } from "@/lib/engine/schema";
import { buildInitialWorldSchema, sanitizeInitialWorld } from "@/lib/engine/initial-world-schema";
import { buildSimulationOutputSchema } from "@/lib/engine/simulation-schema";
import {
  buildCastChangePrompt,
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

/**
 * 世界線の提案を生成させる形。WorldSetupOutput と同じ形で、文字列は前後の空白を取り除いてから空でないことを確かめる。
 * 提案は画面で編集せずに作成リクエスト（CreateWorldRequest・SetupAnswer）へ渡せるので、それと同じ条件にそろえる。
 */
const WorldSetupGeneration = WorldSetupOutput.extend({
  title: CreateWorldRequest.shape.title,
  rules: z.array(WorldRuleDraft).min(1).max(6),
  questions: z
    .array(
      z.object({
        text: SetupAnswer.shape.questionText,
        options: z.array(z.string().trim().min(1).max(100)).min(2).max(5),
        allowFreeText: z.boolean(),
      }),
    )
    .min(1)
    .max(3),
});

export class LlmWorldLineAi implements WorldLineAi {
  constructor(private readonly gateway: AiGateway) {}

  async inferPersonaFacts({ persona, signal }: Parameters<WorldLineAi["inferPersonaFacts"]>[0]): Promise<PersonaInferenceOutput> {
    const output = await this.gateway.generateStructured(buildPersonaInferencePrompt(persona), PersonaInferenceOutput, { signal });
    // すでにある項目（本人が否定したものを含む）と同じ内容は、もう一度は出さない。同じ応答の中の重複も1件にする
    // （2件残ると、片方だけ否定されても、もう片方が物語に使われてしまうため）
    const known = new Set(persona.facts.map((f) => f.content.trim()));
    const facts = output.facts.filter((f) => {
      const content = f.content.trim();
      // 空白だけの項目は「AIが理解したあなた」の空欄になるので捨てる
      if (!content || known.has(content)) return false;
      known.add(content);
      return true;
    });
    return PersonaInferenceOutput.parse({ facts });
  }

  async proposeWorldSetup({ persona, premise, signal }: Parameters<WorldLineAi["proposeWorldSetup"]>[0]): Promise<WorldSetupOutput> {
    const output = await this.gateway.generateStructured(buildWorldSetupPrompt({ persona, premise }), WorldSetupGeneration, { signal });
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

  async proposeChoices({ signal, ...input }: Parameters<WorldLineAi["proposeChoices"]>[0]): Promise<ChoicesOutput> {
    const output = await this.gateway.generateStructured(buildChoicesPrompt(input), buildChoicesOutputSchema(input.state, { abilityRule: input.abilityRule }), { signal });
    return ChoicesOutput.parse(output);
  }

  async detectCastChanges({ signal, ...input }: Parameters<WorldLineAi["detectCastChanges"]>[0]): Promise<CastChangeOutput> {
    const output = await this.gateway.generateStructured(buildCastChangePrompt(input), buildCastChangeSchema(input.leavableIds), { signal });
    return CastChangeOutput.parse(output);
  }
}
