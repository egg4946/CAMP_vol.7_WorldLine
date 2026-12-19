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

const LOCAL_DATE_TIME = /^(\d{4}-\d{2}-\d{2})T(\d{2}):/;

/** ISO 8601 の日時に書かれている「時」（時差を変換せず、文字どおりに読む）。形が違えば null */
export function localHour(iso: string): number | null {
  const m = LOCAL_DATE_TIME.exec(iso);
  return m ? Number(m[2]) : null;
}

/** 2つの日時が、書かれている日付（文字どおり）で同じ日か */
export function sameLocalDay(a: string, b: string): boolean {
  const x = LOCAL_DATE_TIME.exec(a);
  const y = LOCAL_DATE_TIME.exec(b);
  return x !== null && y !== null && x[1] === y[1];
}

/** 半分だけ中間へ戻るまでの日数（体力・気力は早く、信用・習熟・信頼・親しさはゆっくり） */
const HALF_LIFE: Record<Stat, number> = { stamina: 5, morale: 10, reputation: 180, mastery: 240 };
const TRUST_HALF_LIFE = 200;
const CLOSENESS_HALF_LIFE = 150;
const STAT_TARGET = 50;
const TRUST_TARGET = 50;

/**
 * value を target へ、days 日ぶん戻す。
 * 結果を整数にするとき、端数は「その端数の確率で切り上げる」（確率的な丸め）。ふつうに四捨五入すると、
 * 1日ずつ進めたときの小さな変化（0.1など）が毎回0に丸められ、短いターンを何度重ねても数値が動かないため。
 * 乱数の代わりに、日付と対象から作った決まった値を使う（同じ状態・同じ日数なら、結果は同じ）。
 */
function drift(value: number, target: number, halfLife: number, days: number, key: string): number {
  const exact = target + (value - target) * 0.5 ** (days / halfLife);
  const floor = Math.floor(exact);
  return clampScore(exact - floor > unitHash(key) ? floor + 1 : floor);
}

/** 文字列から 0以上1未満の決まった値を作る（FNV-1a） */
function unitHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 2 ** 32;
}

/**
 * 時間の経過による数値の小さな変化だけを適用する（元の状態は変更しない）。日付・ターン・履歴は変えない。
 * 体力・気力は中間へ早めに戻り、信用・習熟・登場人物どうしの親しさは、関わらないうちにゆっくり中間へ戻る。
 * 主人公への信頼は、中間より高いときだけゆっくり下がる（会っていない人の信頼は上がらない）。
 */
export function advanceTime(state: WorldState, days: number): WorldState {
  const next = structuredClone(state);
  if (days <= 0) return next;
  const stats = next.protagonist.stats;
  const key = (target: string) => `${state.currentDate}|${days}|${target}`;
  for (const stat of Object.keys(HALF_LIFE) as Stat[]) {
    stats[stat] = drift(stats[stat], STAT_TARGET, HALF_LIFE[stat], days, key(`stat:${stat}`));
  }
  // 信頼は下がるだけ：50より高い人だけがゆっくり50へ戻り、50以下の人は関わらない限り変わらない（設計書 2026-12-19 試遊2回目 8）
  for (const c of next.characters) {
    if (c.trust > TRUST_TARGET) c.trust = drift(c.trust, TRUST_TARGET, TRUST_HALF_LIFE, days, key(`trust:${c.id}`));
  }
  for (const b of next.bonds) {
    b.closeness = drift(b.closeness, DEFAULT_CLOSENESS, CLOSENESS_HALF_LIFE, days, key(`bond:${b.characterIds.join("|")}`));
  }
  return next;
}

/** 経過を表す単位（大きい順。1か月は30日、1年は365日として数える） */
const ELAPSED_UNITS: [hours: number, label: string][] = [
  [365 * 24, "年"],
  [30 * 24, "か月"],
  [7 * 24, "週間"],
  [24, "日"],
  [1, "時間"],
];

/**
 * 実際に進んだ日数を、描写にそのまま書ける言葉にする（例：2.25 →「2日と6時間」）。
 * AIに日数の数字を渡すと換算を誤る（「一日一万二千三百時間」など）ため、プログラムが言葉にしてから渡す。
 * 0でない上位2つの単位までを書き、それより細かい残りがあれば先頭に「約」を付ける。
 */
export function describeElapsed(days: number): string {
  let rest = Math.round(days * 24);
  if (rest <= 0) return "時間はほとんど進んでいない";
  const parts: string[] = [];
  for (const [hours, label] of ELAPSED_UNITS) {
    const count = Math.floor(rest / hours);
    if (count === 0) continue;
    if (parts.length === 2) return `約${parts.join("と")}`;
    parts.push(`${count}${label}`);
    rest -= count * hours;
  }
  return parts.join("と");
}
