/**
 * ★ AI処理の入口（バックエンドとAIの境界） ★
 * APIの実装（src/app/api, src/server/*）は、LLMをここ経由でしか使わない。
 * 実装は2つ：
 *   - LlmWorldLineAi（本物のLLM。Groq か LM Studio）… src/server/ai/llm.ts
 *   - MockWorldLineAi（固定データ）               … src/server/ai/mock.ts  ← LLMなしで開発・テストするとき
 * どれを使うかは環境変数 AI_PROVIDER（groq | lmstudio | mock）で切り替える（src/server/ai/provider.ts）。
 * signal にはクライアントの切断（request.signal）を渡す。切断されたらAIの処理も止まる。
 */
import type { CastChangeOutput, ChoicesOutput, InitialWorldOutput, PersonaInferenceOutput, WorldSetupOutput } from "@/contracts/ai";
import type { ChoiceTaken } from "@/contracts/schemas";
import type {
  ActionIntent,
  ActionInterpretation,
  ActionOutcome,
  EventCandidate,
  OutcomeLevel,
  PendingDecision,
  SimulationOutput,
  UserPersona,
  WorldRule,
  WorldState,
} from "@/lib/engine/schema";
import type { AbilityChoiceRule } from "@/lib/engine/premise";
import type { WorldEventSeed } from "@/lib/engine/world-events";
import type { z } from "zod";

export type ChoiceTakenValue = z.infer<typeof ChoiceTaken>;

/** 世界の出来事を書く入力（設計書 6.6・6.7） */
export type ProposeEventsInput = {
  persona: UserPersona;
  /** 出来事の日まで時間を進め、日付もその日にした状態 */
  state: WorldState;
  /** プログラムが決めたタネ（カテゴリ・人物・伏線） */
  seed: WorldEventSeed;
  /** 出来事が起きた日（ISO 8601） */
  at: string;
  /**
   * このターンの行動と結果（行動の記録のID）。
   * choiceLabel は、反応のタネで選択肢を選んだときだけ、そのラベル（intent.summary は抽象的なことがあるので、何をしたかの具体的な中身として添える）。
   * それ以外は null。成否は level が正。
   * ruleViolation は、自由入力が世界のルールに反した（抽選せずに失敗にした）か。省略は false（能力も発動していない）
   */
  action: { intent: ActionIntent; level: OutcomeLevel; eventId: string; choiceLabel?: string | null; ruleViolation?: boolean };
  signal?: AbortSignal;
};

/** 次の選択肢を作る入力（設計書 2026-12-17 A-3・A-4） */
export type ProposeChoicesInput = {
  persona: UserPersona;
  state: WorldState;
  narrative: string;
  /** 前のターンに出した選択肢のラベル（最大4件。選ばれなかったものも）。同じ案を繰り返さないために使う */
  previousChoiceLabels: string[];
  /** このターンの出来事が主人公のいない場面なら、そのタイトルと要約（主人公は知らない）。それ以外は null */
  unknownToProtagonist: { title: string; summary: string } | null;
  /** use_ability の選択肢の決まり（プログラムが abilityChoiceRule で決める。設計書 2026-12-19 試遊2回目 4） */
  abilityRule: AbilityChoiceRule;
  signal?: AbortSignal;
};

/** 1ターンの描写の入力（設計書 6.8） */
export type NarrateTurnInput = {
  persona: UserPersona;
  /** ターンを始める前の状態 */
  before: WorldState;
  /** 行動・時間の経過・世界の出来事をすべて適用した後の状態 */
  after: WorldState;
  /**
   * 行動の形と、プログラムが決めた結果。
   * ruleViolation は、自由入力が世界のルールに反した（抽選せずに失敗にした）か。省略は false（設計書 2026-12-19 試遊の修正 2）
   */
  action: { intent: ActionIntent; outcome: ActionOutcome; ruleViolation?: boolean };
  /** このターンに起きた世界の出来事（無ければ null） */
  worldEvent: EventCandidate | null;
  /**
   * worldEvent についてプログラムが決めたこと（worldEvent が無ければ null）。
   * at は出来事が起きた日時（決断の無い出来事のあとも時間は進むので、after.currentDate とは違うことがある）。
   * withoutProtagonist は主人公のいない場面か（タネのとおり）
   */
  worldEventScene: { at: string; withoutProtagonist: boolean } | null;
  /** 実際に経過した日数 */
  elapsedDays: number;
  choiceTaken: ChoiceTakenValue;
  /** 前のターンで保留になっていた決断（行動がそれへの応答か、見送りかを描写する） */
  respondedDecision: PendingDecision | null;
  /** 進める元のターンの本文（場所と状況を前のターンから続けるため）。無ければ省略 */
  previousNarrative?: string;
  signal?: AbortSignal;
};

/** 描写のあとの、登場人物の顔ぶれの変化の判定の入力（設計書 2026-12-20 登場人物の顔ぶれの変化） */
export type DetectCastChangesInput = {
  /** 行動・時間の経過・世界の出来事を適用した後の状態 */
  state: WorldState;
  /** このターンの描写 */
  narrative: string;
  /** このターンの世界の出来事（タイトルと要約だけ。無ければ null） */
  worldEvent: { title: string; summary: string } | null;
  /** 主人公のいない場面の出来事（そこにだけ出た人は加えない。無ければ null） */
  unknownToProtagonist: { title: string; summary: string } | null;
  /** 退場の候補のID（leavableCharacterIds） */
  leavableIds: string[];
  signal?: AbortSignal;
};

export interface WorldLineAi {
  /** 基本プロフィールから、未確認の人物像の項目を推測する。既にある項目・本人が否定した項目は推測しない（無ければ空） */
  inferPersonaFacts(input: { persona: UserPersona; signal?: AbortSignal }): Promise<PersonaInferenceOutput>;

  /** 起こす出来事（premise）から、世界のルール案と第2段階の質問を作る */
  proposeWorldSetup(input: { persona: UserPersona; premise: string; signal?: AbortSignal }): Promise<WorldSetupOutput>;

  /**
   * 確定したルールから、世界の初期状態の素材・導入文・最初の選択肢を作る。
   * 登場人物は、身近な人（persona.people）以外の **追加の** 人物だけを出す（身近な人はプログラムが必ず登場人物にする）。
   * 数値（主人公の数値・信頼・親しさ）は出さない。出力は buildInitialWorld（src/lib/engine/relations.ts）で最初の状態と選択肢にする
   */
  createInitialWorld(input: {
    persona: UserPersona;
    title: string;
    premise: string;
    rules: WorldRule[];
    /** ゲーム開始日時（ISO 8601） */
    startDate: string;
    signal?: AbortSignal;
  }): Promise<InitialWorldOutput>;

  /**
   * 自由入力を行動の形に読み替え、世界のルールに反するか（feasible）を判定する（設計書 6.4・6.4.1）。
   * 相手・事実のIDは buildInterpretationSchema で実在するものに絞る。成否は判定しない（プログラムが抽選する）
   */
  interpretAction(input: { persona: UserPersona; state: WorldState; text: string; signal?: AbortSignal }): Promise<ActionInterpretation>;

  /** 世界の出来事を、タネに沿って1〜2件書く（検証・選択・適用はプログラム側） */
  proposeEvents(input: ProposeEventsInput): Promise<SimulationOutput>;

  /** 行動の結果・時間の経過・世界の出来事を、まとめて1回で描写する（文章を少しずつ返す） */
  narrateTurn(input: NarrateTurnInput): AsyncIterable<string>;

  /**
   * 描写のあとに、次の行動の選択肢を作る（自分らしい選択と意外な選択を混ぜる）。各選択肢に行動の形を付ける。
   * state.pendingDecision があれば、それに答える選択肢にする
   */
  proposeChoices(input: ProposeChoicesInput): Promise<ChoicesOutput>;

  /**
   * 描写のあとに、登場人物の顔ぶれの変化（主人公が会った新しい人・物語から去った人）を、本文の引用つきで答える。
   * 退場のIDは leavableIds に絞る。照合と当てはめはプログラム（applyCastChanges）が行う
   */
  detectCastChanges(input: DetectCastChangesInput): Promise<CastChangeOutput>;
}
