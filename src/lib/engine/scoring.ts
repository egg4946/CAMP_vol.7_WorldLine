import type { EventCandidate, EventCategory, WorldState } from "./schema";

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

/** 直近何件のイベントを見て、同じカテゴリの連続を減点するか */
const RECENT_WINDOW = 5;
/** 直近に同カテゴリが1件あるごとに新鮮さから引く点数 */
const REPEAT_PENALTY = 15;

/**
 * 新鮮さはLLMの自己評価だけに頼らず、直近のイベント構成からも計算する。
 * 例：成功イベントが続いていれば、同じカテゴリの候補の新鮮さを下げる。
 */
export function adjustedNovelty(candidate: EventCandidate, history: WorldState["eventHistory"]): number {
  const recent = history.slice(-RECENT_WINDOW);
  const repeats = recent.filter((e) => e.category === candidate.category).length;
  return clamp(candidate.scores.novelty - repeats * REPEAT_PENALTY, 0, 100);
}

export function scoreCandidate(
  candidate: EventCandidate,
  state: WorldState,
  weights: ScoreWeights = DEFAULT_WEIGHTS,
): number {
  const s = candidate.scores;
  return (
    weights.personaRelevance * s.personaRelevance +
    weights.causalConsistency * s.causalConsistency +
    weights.novelty * adjustedNovelty(candidate, state.eventHistory) +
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
  options: SelectOptions = {},
): ScoredCandidate | null {
  const { weights = DEFAULT_WEIGHTS, topK = 3, sharpness = 2, rng = Math.random } = options;
  if (candidates.length === 0) return null;

  const ranked = candidates
    .map((candidate) => ({ candidate, score: scoreCandidate(candidate, state, weights) }))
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

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
