/**
 * 世界の出来事を起こすか・いつ・何をタネにするかをプログラムが決める（設計書 6.7）。
 * AIはタネに沿って出来事を書くだけ。
 */
import { getCloseness } from "./relations";
import { CATEGORY_INTENSITY, categoryCounts, type Rng } from "./scoring";
import { EventCategory, type ActionKind, type Character, type OutcomeLevel, type UserPersona, type WorldState } from "./schema";

/** 世界の出来事のタネ（AIはこの範囲で出来事を書く） */
export type WorldEventSeed = {
  category: EventCategory;
  /** 関わる人物。withoutProtagonist なら2人 */
  characterIds: string[];
  /** 進める伏線（無ければ null） */
  threadId: string | null;
  /** 原因の出来事（このターンの行動の記録と、伏線の起点） */
  causeEventIds: string[];
  /** 主人公がいない、登場人物どうしの出来事か */
  withoutProtagonist: boolean;
};

const BASE_CHANCE = 1 / 3;
const MIN_CHANCE = 0.05;
const MAX_CHANCE = 0.9;

/** 未解決の伏線の古さ（何ターン前に開いたか）。無ければ -1 */
function oldestOpenThreadAge(state: WorldState): number {
  const turnOf = new Map(state.eventHistory.map((e) => [e.id, e.turn]));
  let oldest = -1;
  for (const t of state.threads) {
    if (t.resolved) continue;
    const age = state.turn - (turnOf.get(t.originEventId) ?? state.turn);
    oldest = Math.max(oldest, age);
  }
  return oldest;
}

/**
 * このターンに世界の出来事を起こすか。基本は約1/3。
 * 進める期間が長いほど・未解決の伏線が古いほど起きやすく、秘密を打ち明けた・対立したなど行動の結果が大きかったターンは起きにくい。
 */
export function shouldTriggerWorldEvent(
  state: WorldState,
  input: { days: number; actionLevel: OutcomeLevel; actionKind: ActionKind },
  rng: Rng,
): boolean {
  let chance = BASE_CHANCE;
  chance += 0.12 * Math.log10(1 + Math.max(0, input.days));
  const age = oldestOpenThreadAge(state);
  if (age > 0) chance += Math.min(0.2, 0.03 * age);
  if ((input.actionKind === "reveal" || input.actionKind === "confront") && input.actionLevel === "success") chance -= 0.15;
  chance = Math.min(MAX_CHANCE, Math.max(MIN_CHANCE, chance));
  return rng() < chance;
}

/** 重み付きで1つ選ぶ（重みはすべて正） */
function pickWeighted<T>(items: readonly T[], weight: (item: T) => number, rng: Rng): T {
  const weights = items.map(weight);
  let roll = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < items.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return items[i];
  }
  return items[items.length - 1];
}

/** 直近5件 */
const RECENT = 5;
/** 登録した人が2人以上いるとき、友人同士の出来事にする確率 */
const WITHOUT_PROTAGONIST_CHANCE = 0.25;
/** 登録した人を選ぶ確率（残りは全員から選ぶ） */
const REGISTERED_PREFERENCE = 0.8;
/** 未解決の伏線があるとき、それを進める確率 */
const THREAD_CHANCE = 0.7;

/**
 * カテゴリの重み：直近に多いカテゴリは下げ（新鮮さ）、穏やかな出来事が続いたら激しいものを、激しいものが続いたら穏やかなものを上げる（テンポ）。
 * 意外性を好む人は、世界の変化・偶発的な出来事が少し出やすい。
 */
function categoryWeight(state: WorldState, persona: UserPersona, category: EventCategory): number {
  const recent = state.eventHistory.slice(-RECENT);
  const repeats = categoryCounts(recent)[category];
  let weight = Math.max(0.1, 1 - 0.25 * repeats);
  const last = recent.slice(-3);
  const average = last.length ? last.reduce((sum, e) => sum + CATEGORY_INTENSITY[e.category], 0) / last.length : 1;
  const intensity = CATEGORY_INTENSITY[category];
  if (average <= 0.7) weight *= 1 + 0.3 * intensity;
  else if (average >= 1.5) weight *= 1 + 0.3 * (2 - intensity);
  if (category === "world_change" || category === "accident") weight *= 1 + (persona.storyPreference.surprise - 50) / 200;
  return weight;
}

/** 世界の出来事のタネを決める（カテゴリ・人物・伏線） */
export function chooseWorldEventSeed(state: WorldState, persona: UserPersona, actionEventId: string, rng: Rng): WorldEventSeed {
  const category = pickWeighted(EventCategory.options, (c) => categoryWeight(state, persona, c), rng);

  const registered = state.characters.filter((c) => c.registeredPersonId !== null);
  let characterIds: string[] = [];
  let withoutProtagonist = false;
  if (registered.length >= 2 && rng() < WITHOUT_PROTAGONIST_CHANCE) {
    // 友人同士の出来事：親しい組ほど選ばれやすい
    const pairs: [Character, Character][] = [];
    for (let i = 0; i < registered.length; i++) {
      for (let j = i + 1; j < registered.length; j++) pairs.push([registered[i], registered[j]]);
    }
    const [a, b] = pickWeighted(pairs, ([x, y]) => 10 + getCloseness(state, x.id, y.id), rng);
    characterIds = [a.id, b.id];
    withoutProtagonist = true;
  } else if (state.characters.length > 0) {
    const pool = registered.length > 0 && rng() < REGISTERED_PREFERENCE ? registered : state.characters;
    characterIds = [pool[Math.floor(rng() * pool.length)].id];
  }

  // 伏線：古い未解決のものを優先する
  const turnOf = new Map(state.eventHistory.map((e) => [e.id, e.turn]));
  const open = state.threads.filter((t) => !t.resolved);
  let threadId: string | null = null;
  const causeEventIds = [actionEventId];
  if (open.length > 0 && rng() < THREAD_CHANCE) {
    const thread = pickWeighted(open, (t) => 1 + state.turn - (turnOf.get(t.originEventId) ?? state.turn), rng);
    threadId = thread.id;
    if (turnOf.has(thread.originEventId) && !causeEventIds.includes(thread.originEventId)) causeEventIds.push(thread.originEventId);
  }

  return { category, characterIds, threadId, causeEventIds, withoutProtagonist };
}

/** 出来事が起きる日（開始から何日後か。0〜days、6時間刻み） */
export function pickEventDay(days: number, rng: Rng): number {
  if (days <= 0) return 0;
  return Math.min(days, Math.floor(rng() * (days * 4 + 1)) / 4);
}
