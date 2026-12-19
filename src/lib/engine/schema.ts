/**
 * WorldLineのドメイン型の正本。
 * zodスキーマ1つを「LLMの出力形式（JSON Schema）」「出力の検証」「DBのJSON」「画面の型」に使い回す。
 */
import { z } from "zod";

/** すべてのIDの形（APIの入力でもそのまま使えるように、ここで1か所だけ決める） */
export const EntityId = z.string().min(1).max(100);

/** 0〜100の整数（主人公の数値・信頼・親しさ） */
export const Score100 = z.number().int().min(0).max(100);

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

/** 身近な人と主人公との関係の区分（プログラムが初期の信頼・親しさを決めるのに使う） */
export const RelationKind = z.enum(["friend", "school_work", "family", "partner", "senior_junior", "other"]);
export type RelationKind = z.infer<typeof RelationKind>;

/**
 * 自分で登録する身近な人（現実の人間関係）。実名ではなく呼び名で登録する。
 * 登録の変更は、作成済みの世界線には反映しない（世界線は作ったときのスナップショット）。
 */
export const RegisteredPerson = z.object({
  /** 最大90文字（登場人物のIDにするとき、前に短い印を付けても100文字を超えないため） */
  id: z.string().min(1).max(90),
  /** 呼び名（あだ名や「友人A」など。実名は書かない） */
  nickname: z.string().min(1).max(20),
  relation: RelationKind,
  /** ひとこと特徴（描写の材料） */
  note: z.string().max(100),
});
export type RegisteredPerson = z.infer<typeof RegisteredPerson>;

export const UserPersona = z.object({
  id: EntityId,
  occupation: z.string(),
  interests: z.array(z.string()),
  values: z.array(z.string()),
  dailyLife: z.string(),
  facts: z.array(PersonaFact),
  storyPreference: StoryPreference,
  /** 身近な人（最大8人） */
  people: z.array(RegisteredPerson).max(8),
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
  /** 主人公への信頼（0〜100）。プログラムが初期値を決め、出来事で変わる */
  trust: Score100,
  /** 身近な人から作った人物なら、その人のID（RegisteredPerson.id）。AIが作った人物は null */
  registeredPersonId: EntityId.nullable(),
});
export type Character = z.infer<typeof Character>;

/** ゲーム内の主人公。現実のPersonaとは別に管理する */
export const Protagonist = z.object({
  occupation: z.string(),
  /** 所持金（円）。扱わない世界線ではnull */
  money: z.number().nullable(),
  abilities: z.array(z.string()),
  currentGoals: z.array(z.string()),
  /** 主人公の数値（0〜100の整数）。行動の成功確率に効き、行動の結果や時間の経過で変わる。名前は仮（設計書 6.1） */
  stats: z.object({
    /** 体力：体を使う行動、能力の使用 */
    stamina: Score100,
    /** 気力：何かに挑む・続ける行動 */
    morale: Score100,
    /** 信用：周囲からの評価。人に頼む・説得する行動 */
    reputation: Score100,
    /** 能力の習熟：非現実的な出来事をどれだけ扱えるか */
    mastery: Score100,
  }),
});
export type Protagonist = z.infer<typeof Protagonist>;

/** 主人公の数値の種類 */
export const Stat = z.enum(["stamina", "morale", "reputation", "mastery"]);
export type Stat = z.infer<typeof Stat>;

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

/** 行動の結果 */
export const OutcomeLevel = z.enum(["success", "partial", "failure"]);
export type OutcomeLevel = z.infer<typeof OutcomeLevel>;

/** 登場人物どうしの親しさ（0〜100） */
export const Bond = z.object({
  characterIds: z.tuple([EntityId, EntityId]),
  closeness: Score100,
});
export type Bond = z.infer<typeof Bond>;

/** 保留中の決断（決断が必要な世界の出来事と、ひとことの問い） */
export const PendingDecision = z.object({
  eventId: EntityId,
  question: z.string().min(1).max(200),
});
export type PendingDecision = z.infer<typeof PendingDecision>;

/** 行動の記録のIDの頭（action-t<ターン>）。世界の出来事のIDには使わせない（後のターンの行動の記録と衝突するため） */
export const ACTION_EVENT_ID_PREFIX = "action-";

export const EventRecord = z.object({
  id: EntityId,
  turn: z.number().int(),
  at: z.string(),
  title: z.string(),
  summary: z.string(),
  category: EventCategory,
  causeEventIds: z.array(EntityId),
  /** 行動の記録なら、その結果（成功／一部成功／失敗）。世界の出来事は null */
  outcome: OutcomeLevel.nullable(),
  /** 世界のルールに反した自由入力だったので、抽選せずに失敗にした（true のときだけ入れる。設計書 2026-12-19 試遊2回目 11） */
  ruleViolation: z.literal(true).optional(),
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
  /** 登場人物どうしの親しさ（組ごと。IDは辞書順で小さい方が先。組が無ければ40とみなす） */
  bonds: z.array(Bond),
  /** 決断が必要な出来事で時間が止まったとき、何への決断か。次のターンに進んだら消す */
  pendingDecision: PendingDecision.nullable(),
  /**
   * premise（能力・出来事）が最後に物語に出たターン（ルール違反でない use_ability の行動か、採用した world_change の出来事）。
   * 無ければ 0（導入で出た）。公開しない（設計書 2026-12-19 試遊2回目 4）
   */
  premiseLastSeenTurn: z.number().int().min(0).optional(),
  /**
   * 能力を最後に実際に発動した日時（ルール違反でない use_ability の行動だけ。world_change の余波では変えない）。
   * null は記録を始めてから発動していない。無い（古い状態）は分からない。公開しない
   */
  abilityLastActivatedAt: z.string().nullable().optional(),
});
export type WorldState = z.infer<typeof WorldState>;

/** 次のターンまでに進める時間の目安（数時間・1日・1週間・1か月・1年） */
export const TimeSkip = z.enum(["hours", "day", "week", "month", "year"]);
export type TimeSkip = z.infer<typeof TimeSkip>;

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
  /** 主人公の数値を変える（適用時に0〜100に丸める。1つの効果で最大 MAX_EFFECT_DELTA） */
  z.object({ type: z.literal("change_stat"), stat: Stat, delta: z.number() }),
  /** 登場人物の主人公への信頼を変える */
  z.object({ type: z.literal("change_trust"), characterId: EntityId, delta: z.number() }),
  /** 登場人物どうしの親しさを変える */
  z.object({ type: z.literal("change_bond"), characterIds: z.tuple([EntityId, EntityId]), delta: z.number() }),
]);
export type WorldEffect = z.infer<typeof WorldEffect>;

/** 1つの効果で数値が動く量の上限（同じ対象への変化は、1件の出来事・行動の結果の中での合計にも同じ上限をかける） */
export const MAX_EFFECT_DELTA = 15;

/** 「このNPCがこの事実を知っていること」が前提条件 */
export const KnowledgeRequirement = z.object({
  characterId: EntityId,
  factId: EntityId,
});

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
  /** 決断が必要な候補（requiresPlayerDecision=true）だけ、ひとことの問い。それ以外は null */
  decisionQuestion: z.string().min(1).max(200).nullable(),
});
export type EventCandidate = z.infer<typeof EventCandidate>;

/** LLM呼び出し①の出力 */
export const SimulationOutput = z.object({
  candidates: z.array(EventCandidate).min(1).max(6),
});
export type SimulationOutput = z.infer<typeof SimulationOutput>;

// ───────── 行動の形（プレイヤーの行動を、AIとプログラムが扱いやすい小さな形にしたもの） ─────────

export const ActionKind = z.enum(["talk", "reveal", "help", "confront", "use_ability", "work", "rest", "other"]);
export type ActionKind = z.infer<typeof ActionKind>;

export const ActionApproach = z.enum(["careful", "normal", "bold"]);
export type ActionApproach = z.infer<typeof ActionApproach>;

/**
 * 行動の形。使う前に必ずプログラムが検証する（相手は実在するか、事実は主人公が知っているか。設計書 6.4）。
 * 世界のルールに反するか（feasible）は持たない。それは自由入力の読み替えの結果（ActionInterpretation）だけが持つ。
 */
export const ActionIntent = z.object({
  kind: ActionKind,
  /** 相手の登場人物のID。いなければ null */
  targetCharacterId: EntityId.nullable(),
  /** 打ち明けるなどの対象の事実（主人公が知っている事実のID）。無ければ null */
  factId: EntityId.nullable(),
  approach: ActionApproach,
  /** ひとことの要約（行動の記録のタイトルにも使う） */
  summary: z.string().min(1).max(100),
});
export type ActionIntent = z.infer<typeof ActionIntent>;

/** 自由入力の読み替えの結果。feasible=false（世界のルールに反する）なら、プログラムが結果を失敗にする（設計書 6.4.1） */
export const ActionInterpretation = z.object({ intent: ActionIntent, feasible: z.boolean() });
export type ActionInterpretation = z.infer<typeof ActionInterpretation>;

/** 行動の結果（プログラムが抽選で決める。chance は成功確率、effects は結果の表から決めた効果） */
export const ActionOutcome = z.object({
  level: OutcomeLevel,
  chance: z.number().min(0).max(1),
  effects: z.array(WorldEffect),
});
export type ActionOutcome = z.infer<typeof ActionOutcome>;

// ───────── 選択肢（LLM呼び出し②の出力の一部） ─────────

export const Choice = z.object({
  /** 次のターンへ進めるとき AdvanceRequest.action.choiceId にそのまま渡す */
  id: EntityId,
  label: z.string().min(1).max(100),
  /** 自分らしい / 意外 。自由入力はUI側で別に用意する */
  kind: z.enum(["persona_aligned", "unexpected"]),
  /** この選択肢を選んだときの行動の形。選んだときはAIを呼ばずにこれを使う（使う前に、進める元のターンの状態で検証する） */
  intent: ActionIntent,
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
