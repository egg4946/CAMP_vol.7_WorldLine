/**
 * WorldLineのドメイン型の正本。
 * zodスキーマ1つを「LLMの出力形式（JSON Schema）」「出力の検証」「DBのJSON」「画面の型」に使い回す。
 */
import { z } from "zod";

/** すべてのIDの形（APIの入力でもそのまま使えるように、ここで1か所だけ決める） */
export const EntityId = z.string().min(1).max(100);

// ───────── Persona Engine（現実のユーザー） ─────────

export const PersonaFactCategory = z.enum([
  "basic", // 基本情報
  "daily", // 日常生活
  "ability", // 能力・経験
  "value", // 価値観
  "relation", // 人間関係
  "tendency", // 行動傾向
]);

export const PersonaFact = z.object({
  id: EntityId,
  category: PersonaFactCategory,
  content: z.string(),
  source: z.enum(["user", "ai_inference"]),
  status: z.enum(["confirmed", "unconfirmed", "rejected"]),
});
export type PersonaFact = z.infer<typeof PersonaFact>;

/** 物語の雰囲気（0〜100） */
export const StoryPreference = z.object({
  realism: z.number().min(0).max(100),
  surprise: z.number().min(0).max(100),
  conflict: z.number().min(0).max(100),
});
export type StoryPreference = z.infer<typeof StoryPreference>;

export const UserPersona = z.object({
  id: EntityId,
  occupation: z.string(),
  interests: z.array(z.string()),
  values: z.array(z.string()),
  dailyLife: z.string(),
  facts: z.array(PersonaFact),
  storyPreference: StoryPreference,
});
export type UserPersona = z.infer<typeof UserPersona>;

// ───────── World Simulation Engine（ゲーム内の世界） ─────────

/** 世界の法則。ゲーム開始時に確定し、AIは途中で変更できない */
export const WorldRule = z.object({
  id: EntityId,
  description: z.string(),
});
export type WorldRule = z.infer<typeof WorldRule>;

/** 世界の中の事実（秘密を含む）。誰が知っているかを管理する */
export const WorldFact = z.object({
  id: EntityId,
  content: z.string(),
  /** 主人公が知っているか */
  knownByProtagonist: z.boolean(),
});
export type WorldFact = z.infer<typeof WorldFact>;

export const Character = z.object({
  id: EntityId,
  name: z.string(),
  role: z.string(),
  goals: z.array(z.string()),
  /** このNPCが知っているWorldFactのID */
  knownFactIds: z.array(EntityId),
  memories: z.array(z.string()),
  relationship: z.object({
    description: z.string(),
    recentChanges: z.array(z.string()),
  }),
});
export type Character = z.infer<typeof Character>;

/** ゲーム内の主人公。現実のPersonaとは別に管理する */
export const Protagonist = z.object({
  occupation: z.string(),
  /** 所持金（円）。扱わない世界線ではnull */
  money: z.number().nullable(),
  abilities: z.array(z.string()),
  currentGoals: z.array(z.string()),
});
export type Protagonist = z.infer<typeof Protagonist>;

export const EventCategory = z.enum([
  "protagonist", // 主人公起因
  "world_change", // 世界改変起因
  "relationship", // 人間関係起因
  "society", // 社会起因
  "daily", // 日常起因
  "accident", // 偶発的な出来事
  "past_effect", // 過去の影響
]);
export type EventCategory = z.infer<typeof EventCategory>;

export const EventRecord = z.object({
  id: EntityId,
  turn: z.number().int(),
  at: z.string(),
  title: z.string(),
  summary: z.string(),
  category: EventCategory,
  causeEventIds: z.array(EntityId),
});
export type EventRecord = z.infer<typeof EventRecord>;

/** 未解決の出来事（伏線）。後のイベントの原因になる */
export const Thread = z.object({
  id: EntityId,
  description: z.string(),
  originEventId: EntityId,
  resolved: z.boolean(),
});
export type Thread = z.infer<typeof Thread>;

export const WorldState = z.object({
  turn: z.number().int().min(0),
  /** ゲーム内の現在日時（ISO 8601） */
  currentDate: z.string(),
  premise: z.string(),
  protagonist: Protagonist,
  rules: z.array(WorldRule),
  facts: z.array(WorldFact),
  characters: z.array(Character),
  eventHistory: z.array(EventRecord),
  threads: z.array(Thread),
});
export type WorldState = z.infer<typeof WorldState>;

// ───────── イベント候補（LLMが提案し、プログラムが検証・選択する） ─────────

/** アプリ側が許可した状態変更だけを表す。AIに任意の変更はさせない */
export const WorldEffect = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reveal_fact"), factId: EntityId, characterIds: z.array(EntityId) }),
  z.object({
    type: z.literal("add_fact"),
    fact: z.object({ id: EntityId, content: z.string() }),
    knownByProtagonist: z.boolean(),
    characterIds: z.array(EntityId),
  }),
  z.object({ type: z.literal("change_money"), delta: z.number() }),
  z.object({ type: z.literal("add_goal"), goal: z.string() }),
  z.object({ type: z.literal("remove_goal"), goal: z.string() }),
  z.object({ type: z.literal("add_memory"), characterId: EntityId, memory: z.string() }),
  z.object({ type: z.literal("relationship_change"), characterId: EntityId, change: z.string() }),
  z.object({ type: z.literal("open_thread"), thread: z.object({ id: EntityId, description: z.string() }) }),
  z.object({ type: z.literal("resolve_thread"), threadId: EntityId }),
]);
export type WorldEffect = z.infer<typeof WorldEffect>;

/** 「このNPCがこの事実を知っていること」が前提条件 */
export const KnowledgeRequirement = z.object({
  characterId: EntityId,
  factId: EntityId,
});

/** LLMによる自己評価（0〜100）。最終的な選択はプログラム側で行う */
/** 候補の採点（プログラムが computeScores で計算する。AIには出力させない） */
export const CandidateScores = z.object({
  personaRelevance: z.number().min(0).max(100),
  causalConsistency: z.number().min(0).max(100),
  novelty: z.number().min(0).max(100),
  pacing: z.number().min(0).max(100),
});
export type CandidateScores = z.infer<typeof CandidateScores>;

export const EventCandidate = z.object({
  id: EntityId,
  title: z.string(),
  description: z.string(),
  category: EventCategory,
  causeEventIds: z.array(EntityId),
  relatedPersonaFactIds: z.array(EntityId),
  involvedCharacterIds: z.array(EntityId),
  requiredKnowledge: z.array(KnowledgeRequirement),
  effects: z.array(WorldEffect),
  requiresPlayerDecision: z.boolean(),
});
export type EventCandidate = z.infer<typeof EventCandidate>;

/** LLM呼び出し①の出力 */
export const SimulationOutput = z.object({
  candidates: z.array(EventCandidate).min(1).max(6),
});
export type SimulationOutput = z.infer<typeof SimulationOutput>;

// ───────── 選択肢（LLM呼び出し②の出力の一部） ─────────

export const Choice = z.object({
  /** 次のターンへ進めるとき AdvanceRequest.action.choiceId にそのまま渡す */
  id: EntityId,
  label: z.string().min(1).max(100),
  /** 自分らしい / 意外 。自由入力はUI側で別に用意する */
  kind: z.enum(["persona_aligned", "unexpected"]),
});
export type Choice = z.infer<typeof Choice>;

/** IDが重複していないこと（選択肢などを1つに特定できるように） */
export function hasUniqueIds(items: ReadonlyArray<{ id: string }>): boolean {
  return new Set(items.map((i) => i.id)).size === items.length;
}

/** 1ターン分の選択肢（2〜4件、IDは重複しない） */
export const ChoiceList = z
  .array(Choice)
  .min(2)
  .max(4)
  .refine(hasUniqueIds, { message: "選択肢のIDが重複しています" });
