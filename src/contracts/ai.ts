/**
 * ★ AI出力の契約 ★
 * LLMに出力させるJSONの形。サーバーはこのスキーマで出力を強制・検証してから使う。
 * プロンプトを変えるときも、このスキーマは勝手に変えない（変えるなら呼び出し側と一緒に変える）。
 *
 * イベント候補（呼び出し①）は src/lib/engine/schema.ts の SimulationOutput が正本。
 * 実際にLLMへ渡すときは buildSimulationOutputSchema() でID欄を実在IDに絞ったものを使う。
 */
import { z } from "zod";
import { Character, Choice, PersonaFactCategory, Protagonist, WorldFact } from "@/lib/engine/schema";

/** 人物像の推測（「AIが理解したあなた」） */
export const PersonaInferenceOutput = z.object({
  facts: z
    .array(
      z.object({
        category: PersonaFactCategory,
        content: z.string().min(1).max(200),
      }),
    )
    .min(1)
    .max(6),
});
export type PersonaInferenceOutput = z.infer<typeof PersonaInferenceOutput>;

/** 世界線の初期設定の提案（ルールと第2段階の質問） */
export const WorldSetupOutput = z.object({
  title: z.string().min(1).max(50),
  rules: z.array(z.object({ description: z.string().min(1).max(200) })).min(1).max(6),
  questions: z
    .array(
      z.object({
        text: z.string().min(1).max(200),
        options: z.array(z.string().min(1).max(100)).min(2).max(5),
        allowFreeText: z.boolean(),
      }),
    )
    .min(1)
    .max(3),
});
export type WorldSetupOutput = z.infer<typeof WorldSetupOutput>;

/** 世界線の初期状態（主人公・登場人物・事実・導入文・最初の選択肢） */
export const InitialWorldOutput = z.object({
  protagonist: Protagonist,
  characters: z.array(Character).min(1).max(5),
  facts: z.array(WorldFact).max(10),
  openingNarrative: z.string().min(1).max(2000),
  choices: z.array(Choice).min(2).max(4),
});
export type InitialWorldOutput = z.infer<typeof InitialWorldOutput>;

/** 物語の描写のあとに出す、次の行動の選択肢 */
export const ChoicesOutput = z.object({
  choices: z.array(Choice).min(2).max(4),
});
export type ChoicesOutput = z.infer<typeof ChoicesOutput>;
