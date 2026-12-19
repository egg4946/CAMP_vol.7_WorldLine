/**
 * 世界の出来事を起こすか・いつ・何をタネにするかをプログラムが決める（設計書 6.7）。
 * AIはタネに沿って出来事を書くだけ。
 */
import { getCloseness } from "./relations";
import { addDays, localHour } from "./time";
import { CATEGORY_INTENSITY, categoryCounts, type Rng } from "./scoring";
import { EventCategory, type ActionIntent, type ActionKind, type Character, type EventCandidate, type OutcomeLevel, type UserPersona, type WorldState } from "./schema";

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
  /**
   * 主人公の今の行動への反応（目撃・噂・疑い・ニュース）を書くタネか。無ければ false。
   * 反応のタネは主人公起因・伏線なし・原因は今の行動だけ（設計書 2026-12-17 世界が行動に反応する）
   */
  reactsToAction?: boolean;
};

/** 目立つ行動：能力を使う・対立する・大胆なやり方（世界が反応しやすい） */
export function isConspicuous(intent: Pick<ActionIntent, "kind" | "approach">): boolean {
  return intent.kind === "use_ability" || intent.kind === "confront" || intent.approach === "bold";
}

/** 目立つ行動のターンに足す、世界の出来事の起きやすさ */
const CONSPICUOUS_BONUS = 0.3;
/** 目立つ行動のあと、世界の出来事を「行動への反応」にする確率 */
const REACTION_CHANCE = 0.75;
/** 反応を、主人公のいない場での噂にする確率（登録した人が2人以上いるときだけ） */
const REACTION_GOSSIP_CHANCE = 0.4;
/** 反応が起きる日（行動の何日後か）。時間を長く進めても、反応は行動の直後に来る */
export const REACTION_EVENT_DAY = 0.25;

const BASE_CHANCE = 1 / 2;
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
 * このターンに世界の出来事を起こすか。基本は1/2（身近な人が自分から動く場面を増やす。設計書 2026-12-19 試遊の修正 11）。
 * 進める期間が長いほど・未解決の伏線が古いほど・行動が目立つほど起きやすく、秘密を打ち明けた・対立したなど行動の結果が大きかったターンは起きにくい。
 */
export function shouldTriggerWorldEvent(
  state: WorldState,
  input: { days: number; actionLevel: OutcomeLevel; actionKind: ActionKind; actionApproach?: ActionIntent["approach"] },
  rng: Rng,
): boolean {
  let chance = BASE_CHANCE;
  chance += 0.12 * Math.log10(1 + Math.max(0, input.days));
  const age = oldestOpenThreadAge(state);
  if (age > 0) chance += Math.min(0.2, 0.03 * age);
  if ((input.actionKind === "reveal" || input.actionKind === "confront") && input.actionLevel === "success") chance -= 0.15;
  // 目立つ行動は世界が反応しやすい（足してから上限・下限で丸める）
  if (isConspicuous({ kind: input.actionKind, approach: input.actionApproach ?? "normal" })) chance += CONSPICUOUS_BONUS;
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
/** 身近な人がちょうど1人のとき、その人が選ばれる確率（行動への反応のタネには使わない） */
export const SINGLE_REGISTERED_CHANCE = 0.5;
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

/** 親しい組ほど選ばれやすく、登録した人どうしの組を1つ選ぶ（2人以上いるときだけ呼ぶ） */
function pickRegisteredPair(state: WorldState, registered: Character[], rng: Rng): [Character, Character] {
  const pairs: [Character, Character][] = [];
  for (let i = 0; i < registered.length; i++) {
    for (let j = i + 1; j < registered.length; j++) pairs.push([registered[i], registered[j]]);
  }
  return pickWeighted(pairs, ([x, y]) => 10 + getCloseness(state, x.id, y.id), rng);
}

/**
 * 行動への反応のタネ。配役は、主人公のいない場での噂（登録した人が2人以上のとき）→ 行動の相手 → 登録した人1人 → 人物なし の順。
 * 人物なしなら、AIは架空の目撃者を作らず、行動の痕跡で反応を描く。
 */
function reactionSeed(state: WorldState, actionEventId: string, targetCharacterId: string | null, rng: Rng): WorldEventSeed {
  const common = { category: "protagonist" as const, threadId: null, causeEventIds: [actionEventId], reactsToAction: true };
  const registered = state.characters.filter((c) => c.registeredPersonId !== null);
  if (registered.length >= 2 && rng() < REACTION_GOSSIP_CHANCE) {
    const [a, b] = pickRegisteredPair(state, registered, rng);
    return { ...common, characterIds: [a.id, b.id], withoutProtagonist: true };
  }
  const target = targetCharacterId === null ? undefined : state.characters.find((c) => c.id === targetCharacterId);
  if (target) return { ...common, characterIds: [target.id], withoutProtagonist: false };
  if (registered.length > 0) return { ...common, characterIds: [registered[Math.floor(rng() * registered.length)].id], withoutProtagonist: false };
  return { ...common, characterIds: [], withoutProtagonist: false };
}

/**
 * 世界の出来事のタネを決める（カテゴリ・人物・伏線）。
 * カテゴリの指定があれば、行動への反応やカテゴリの抽選よりも優先する。
 */
export function chooseWorldEventSeed(
  state: WorldState,
  persona: UserPersona,
  actionEventId: string,
  rng: Rng,
  action?: Pick<ActionIntent, "kind" | "approach" | "targetCharacterId">,
  options?: { category?: EventCategory },
): WorldEventSeed {
  const requestedCategory = options?.category;
  if (requestedCategory === undefined && action && isConspicuous(action) && rng() < REACTION_CHANCE) {
    return reactionSeed(state, actionEventId, action.targetCharacterId, rng);
  }
  const category = requestedCategory ?? pickWeighted(EventCategory.options, (c) => categoryWeight(state, persona, c), rng);

  const registered = state.characters.filter((c) => c.registeredPersonId !== null);
  let characterIds: string[] = [];
  let withoutProtagonist = false;
  if (registered.length >= 2 && rng() < WITHOUT_PROTAGONIST_CHANCE) {
    // 友人同士の出来事：親しい組ほど選ばれやすい
    const [a, b] = pickRegisteredPair(state, registered, rng);
    characterIds = [a.id, b.id];
    withoutProtagonist = true;
  } else if (registered.length === 1) {
    // 身近な人が1人だけなら、その人が選ばれるのは半分。外れたら登録していない人物だけから選び、いなければ人物なし（設計書 2026-12-19 試遊2回目 5）
    const others = state.characters.filter((c) => c.registeredPersonId === null);
    if (rng() < SINGLE_REGISTERED_CHANCE) characterIds = [registered[0].id];
    else if (others.length > 0) characterIds = [others[Math.floor(rng() * others.length)].id];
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

  return { category, characterIds, threadId, causeEventIds, withoutProtagonist, reactsToAction: false };
}

/** 出来事が起きる日（開始から何日後か。0〜days、6時間刻み） */
export function pickEventDay(days: number, rng: Rng, start?: string): number {
  if (days <= 0) return 0;
  if (start === undefined) return Math.min(days, Math.floor(rng() * (days * 4 + 1)) / 4);
  // 開始日時があれば、昼の時間帯（8〜22時）に入る枠だけから選ぶ。無ければ最初の枠（設計書 2026-12-19 試遊2回目 6）
  const slots: number[] = [];
  for (let k = 0; k / 4 <= days; k++) if (isDaytime(addDays(start, k / 4))) slots.push(k / 4);
  if (slots.length === 0) return 0;
  return slots[Math.floor(rng() * slots.length)];
}

/** 出来事を起こしてよい時間帯（8時〜22時前） */
function isDaytime(iso: string): boolean {
  const h = localHour(iso);
  return h !== null && h >= DAY_START_HOUR && h < DAY_END_HOUR;
}
const DAY_START_HOUR = 8;
const DAY_END_HOUR = 22;

/**
 * タネの決まりを、AIの候補に保存の前にプログラムで当てはめる（AIの出力に任せない。設計書 2026-12-17）。
 * - 反応のタネ：原因は今の行動だけ（AIが空や別の履歴のIDを返しても、行動への反応として残す）
 * - 主人公のいない場面：新しい事実は主人公が知らないもの（選択肢の「知っている事実」に入れない）
 */
export function pinCandidatesToSeed(candidates: EventCandidate[], seed: WorldEventSeed, actionEventId: string): EventCandidate[] {
  return candidates.map((c) => ({
    ...c,
    causeEventIds: seed.reactsToAction ? [actionEventId] : c.causeEventIds,
    effects: seed.withoutProtagonist ? c.effects.map((e) => (e.type === "add_fact" ? { ...e, knownByProtagonist: false } : e)) : c.effects,
  }));
}

/** 出来事が起きる日（ターンの開始から何日後か）。反応のタネは行動の直後、それ以外は期間の中から抽選する */
export function pickCandidatesDay(seed: WorldEventSeed, days: number, rng: Rng, start?: string): number {
  if (!seed.reactsToAction) return pickEventDay(days, rng, start);
  const day = Math.min(days, REACTION_EVENT_DAY);
  // 反応の時刻が夜中になるなら、行動と同じ時刻にする
  return start !== undefined && !isDaytime(addDays(start, day)) ? 0 : day;
}
