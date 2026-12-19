/**
 * ★ AI出力の契約 ★
 * LLMに出力させるJSONの形。サーバーはこのスキーマで出力を強制・検証してから使う。
 * プロンプトを変えるときも、このスキーマは勝手に変えない（変えるなら呼び出し側と一緒に変える）。
 *
 * イベント候補（呼び出し①）は src/lib/engine/schema.ts の SimulationOutput が正本。
 * 実際にLLMへ渡すときは buildSimulationOutputSchema() でID欄を実在IDに絞ったものを使う。
 */
import { z } from "zod";
import { CastChange } from "@/lib/engine/cast";
import { ActionInterpretation, Character, ChoiceList, PersonaFactCategory, Protagonist, WorldFact } from "@/lib/engine/schema";

/** 人物像の推測（「AIが理解したあなた」）。新しく推測できることが無ければ空でよい */
export const PersonaInferenceOutput = z.object({
  facts: z
    .array(
      z.object({
        category: PersonaFactCategory,
        content: z.string().min(1).max(200),
      }),
    )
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
  /** 主人公の数値（stats）はプログラムが決めるので、AIには出させない */
  protagonist: Protagonist.omit({ stats: true }),
  /** 身近な人以外の、追加の登場人物。信頼などの数値はプログラムが決めるので、AIには出させない */
  characters: z.array(Character.omit({ trust: true, registeredPersonId: true })).min(1).max(5),
  facts: z.array(WorldFact).max(10),
  openingNarrative: z.string().min(1).max(2000),
  choices: ChoiceList,
});
export type InitialWorldOutput = z.infer<typeof InitialWorldOutput>;

/**
 * 物語の描写のあとに出す、次の行動の選択肢と、描写のあとの主人公の目標（0〜3件。整えて1件以上残れば今の目標と差し替え、0件なら前のまま。
 * 設計書 2026-12-19 試遊2回目 7）。生成のスキーマでは goals は必須（buildChoicesOutputSchema）
 */
export const ChoicesOutput = z.object({
  choices: ChoiceList,
  goals: z.array(z.string().trim().min(1).max(40)).max(3).default([]),
});
export type ChoicesOutput = z.infer<typeof ChoicesOutput>;

/** 自由入力の読み替え（行動の形と、世界のルールに反するか）。実際に生成するときは、ID欄を実在IDに絞ったスキーマを使う */
export const ActionInterpretationOutput = ActionInterpretation;
export type ActionInterpretationOutput = z.infer<typeof ActionInterpretationOutput>;

/**
 * 描写のあとの、登場人物の顔ぶれの変化（主人公が会った新しい人・物語から去った人。根拠の引用つき）。
 * 実際に生成するときは、退場のIDを候補に絞ったスキーマ（buildCastChangeSchema）を使い、当てはめは applyCastChanges が確かめてから行う
 */
export const CastChangeOutput = CastChange;
export type CastChangeOutput = z.infer<typeof CastChangeOutput>;
