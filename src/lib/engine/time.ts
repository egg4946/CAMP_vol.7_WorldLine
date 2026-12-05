/**
 * 時間の経過（設計書 6.6）。進めている間の小さな変化はプログラムだけで計算する（AIを呼ばない）。
 * 変化は「中間の値へ指数的に戻る」形なので、日付の順に分けて進めても、まとめて進めてもほぼ同じになる。
 */
import { clampScore, DEFAULT_CLOSENESS } from "./apply";
import type { Stat, TimeSkip, WorldState } from "./schema";

const DAYS: Record<TimeSkip, number> = { hours: 0.25, day: 1, week: 7, month: 30, year: 365 };

/** 進める日数 */
export function skipDays(skip: TimeSkip): number {
  return DAYS[skip];
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** ISO 8601 の日時を days 日進める（末尾の時差の表記はそのまま保つ） */
export function addDays(iso: string, days: number): string {
  const time = Date.parse(iso) + Math.round(days * MS_PER_DAY);
  const offset = /([+-])(\d{2}):(\d{2})$/.exec(iso);
  if (!offset) return new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");
  const sign = offset[1] === "+" ? 1 : -1;
  const offsetMs = sign * (Number(offset[2]) * 60 + Number(offset[3])) * 60 * 1000;
  return new Date(time + offsetMs).toISOString().replace(/\.\d{3}Z$/, offset[0]);
}

/** 半分だけ中間へ戻るまでの日数（体力・気力は早く、信用・習熟・信頼・親しさはゆっくり） */
const HALF_LIFE: Record<Stat, number> = { stamina: 5, morale: 10, reputation: 180, mastery: 240 };
const TRUST_HALF_LIFE = 200;
const CLOSENESS_HALF_LIFE = 150;
const STAT_TARGET = 50;
const TRUST_TARGET = 50;

/** value を target へ、days 日ぶん戻す */
function drift(value: number, target: number, halfLife: number, days: number): number {
  return clampScore(target + (value - target) * 0.5 ** (days / halfLife));
}

/**
 * 時間の経過による数値の小さな変化だけを適用する（元の状態は変更しない）。日付・ターン・履歴は変えない。
 * 体力・気力は中間へ早めに戻り、信用・習熟・主人公への信頼・登場人物どうしの親しさは、関わらないうちにゆっくり中間へ戻る。
 */
export function advanceTime(state: WorldState, days: number): WorldState {
  const next = structuredClone(state);
  if (days <= 0) return next;
  const stats = next.protagonist.stats;
  for (const stat of Object.keys(HALF_LIFE) as Stat[]) {
    stats[stat] = drift(stats[stat], STAT_TARGET, HALF_LIFE[stat], days);
  }
  for (const c of next.characters) c.trust = drift(c.trust, TRUST_TARGET, TRUST_HALF_LIFE, days);
  for (const b of next.bonds) b.closeness = drift(b.closeness, DEFAULT_CLOSENESS, CLOSENESS_HALF_LIFE, days);
  return next;
}
