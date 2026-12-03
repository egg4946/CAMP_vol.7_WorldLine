import type { CandidateScores, EventCandidate, EventCategory, UserPersona, WorldState } from "./schema";

/** S = 0.35P + 0.30C + 0.20N + 0.15T （重みは遊びながら調整する） */
export type ScoreWeights = {
  personaRelevance: number;
  causalConsistency: number;
  novelty: number;
  pacing: number;
};

export const DEFAULT_WEIGHTS: ScoreWeights = {
  personaRelevance: 0.35,
  causalConsistency: 0.3,
  novelty: 0.2,
  pacing: 0.15,
};

/** 新鮮さで、同じカテゴリの連続を見る件数と、1件あたりの減点 */
const NOVELTY_WINDOW = 5;
const REPEAT_PENALTY = 15;
/** 因果とテンポで「直近」とみなす件数 */
const RECENT_WINDOW = 3;

/** 出来事の激しさ（0=穏やか, 1=中くらい, 2=激しい）。テンポの計算に使う */
export const CATEGORY_INTENSITY: Record<EventCategory, number> = {
  daily: 0,
  past_effect: 1,
  relationship: 1,
  protagonist: 1,
  society: 2,
  world_change: 2,
  accident: 2,
};

/** ユーザーの物語の好み（StoryPreference）と、カテゴリの相性（-1〜1） */
const PREFERENCE_AFFINITY: Record<keyof UserPersona["storyPreference"], Partial<Record<EventCategory, number>>> = {
  realism: { daily: 1, past_effect: 1, relationship: 0.5, world_change: -1, accident: -0.5 },
  surprise: { world_change: 1, accident: 1, society: 0.5, daily: -1 },
  conflict: { relationship: 1, accident: 0.5, society: 0.5, daily: -0.5 },
};

/**
 * イベント候補を、候補の中身（参照しているID・効果・カテゴリ）と世界の状態だけから採点する（各0〜100の整数）。
 * AIの自己評価は使わない（実機で、点差がほとんどつかず、中身と食い違う点数もあったため）。
 * 文章の意味は読まないので、「何を参照しているか」をAIに正しく書かせることが前提（ID欄はスキーマで実在IDに絞っている）。
 */
export function computeScores(candidate: EventCandidate, state: WorldState, persona: UserPersona): CandidateScores {
  const history = state.eventHistory;
  const recentIds = new Set(history.slice(-RECENT_WINDOW).map((e) => e.id));
  const personaFacts = new Map(persona.facts.map((f) => [f.id, f]));
  const newThings = candidate.effects.filter((e) => e.type === "add_fact" || e.type === "open_thread").length;

  // P：主人公らしさ … 本人が確認した人物像ほど高く、主人公の目標に関わると高く、物語の好みに合うカテゴリほど高い
  let personaBonus = 0;
  // 同じ根拠を何度挙げても1回分（別々の根拠を挙げた候補と区別するため）
  for (const id of new Set(candidate.relatedPersonaFactIds)) personaBonus += personaFacts.get(id)?.status === "confirmed" ? 20 : 12;
  let p = 40 + Math.min(40, personaBonus);
  if (candidate.category === "protagonist" || candidate.effects.some((e) => e.type === "add_goal" || e.type === "remove_goal")) p += 10;
  for (const [key, affinity] of Object.entries(PREFERENCE_AFFINITY) as [keyof typeof PREFERENCE_AFFINITY, (typeof PREFERENCE_AFFINITY)["realism"]][]) {
    p += ((persona.storyPreference[key] - 50) / 50) * (affinity[candidate.category] ?? 0) * 10;
  }

  // C：因果の自然さ … 過去の出来事（特に直近）が原因で、未解決の伏線を進めるほど高い。新しいことを一度に増やしすぎると下がる
  let c = 40;
  if (candidate.causeEventIds.length > 0) c += 20;
  if (candidate.causeEventIds.some((id) => recentIds.has(id))) c += 10;
  const openThreadOrigins = state.threads.filter((t) => !t.resolved).map((t) => t.originEventId);
  const advancesThread =
    candidate.effects.some((e) => e.type === "resolve_thread") || candidate.causeEventIds.some((id) => openThreadOrigins.includes(id));
  if (advancesThread) c += 20;
  c -= Math.max(0, newThings - 1) * 10;

  // N：新鮮さ … 直近に同じカテゴリが多いほど低く、新しい事実や伏線を持ち込むと高い
  const repeats = history.slice(-NOVELTY_WINDOW).filter((e) => e.category === candidate.category).length;
  const n = 70 - repeats * REPEAT_PENALTY + (newThings > 0 ? 10 : 0);

  // T：テンポ … 穏やかな出来事が続いたら激しい候補を、激しい出来事が続いたら穏やかな候補を高くする。決断を求める出来事は高い
  const recent = history.slice(-RECENT_WINDOW);
  const averageIntensity = recent.length ? recent.reduce((sum, e) => sum + CATEGORY_INTENSITY[e.category], 0) / recent.length : 1;
  const direction = averageIntensity <= 0.7 ? 1 : averageIntensity >= 1.5 ? -1 : 0;
  let t = 60 + 20 * (CATEGORY_INTENSITY[candidate.category] - 1) * direction;
  if (candidate.requiresPlayerDecision) t += 10;

  return { personaRelevance: toScore(p), causalConsistency: toScore(c), novelty: toScore(n), pacing: toScore(t) };
}

export function scoreCandidate(
  candidate: EventCandidate,
  state: WorldState,
  persona: UserPersona,
  weights: ScoreWeights = DEFAULT_WEIGHTS,
): number {
  const s = computeScores(candidate, state, persona);
  return (
    weights.personaRelevance * s.personaRelevance +
    weights.causalConsistency * s.causalConsistency +
    weights.novelty * s.novelty +
    weights.pacing * s.pacing
  );
}

export type Rng = () => number;

/** テストで再現できるよう、シード付き乱数（mulberry32） */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type SelectOptions = {
  weights?: ScoreWeights;
  /** 上位何件から選ぶか */
  topK?: number;
  /** 大きいほど高スコアが選ばれやすい（1なら得点比例） */
  sharpness?: number;
  rng?: Rng;
};

export type ScoredCandidate = { candidate: EventCandidate; score: number };

/**
 * 検証済みの候補から、上位K件を重み付きランダムで1件選ぶ。
 * 毎回最高点を選ばないことで、同じ条件で遊び直しても別の展開が生まれる余地を残す。
 */
export function selectEvent(
  candidates: EventCandidate[],
  state: WorldState,
  persona: UserPersona,
  options: SelectOptions = {},
): ScoredCandidate | null {
  const { weights = DEFAULT_WEIGHTS, topK = 3, sharpness = 2, rng = Math.random } = options;
  if (candidates.length === 0) return null;

  const ranked = candidates
    .map((candidate) => ({ candidate, score: scoreCandidate(candidate, state, persona, weights) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, topK));

  const weightsForPick = ranked.map((r) => Math.pow(Math.max(r.score, 0.0001), sharpness));
  const total = weightsForPick.reduce((sum, w) => sum + w, 0);
  let roll = rng() * total;
  for (let i = 0; i < ranked.length; i++) {
    roll -= weightsForPick[i];
    if (roll <= 0) return ranked[i];
  }
  return ranked[ranked.length - 1];
}

export function categoryCounts(history: WorldState["eventHistory"]): Record<EventCategory, number> {
  const counts = {
    protagonist: 0,
    world_change: 0,
    relationship: 0,
    society: 0,
    daily: 0,
    accident: 0,
    past_effect: 0,
  } satisfies Record<EventCategory, number>;
  for (const e of history) counts[e.category]++;
  return counts;
}

/** 0〜100の整数にそろえる */
function toScore(value: number) {
  return Math.round(clamp(value, 0, 100));
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
