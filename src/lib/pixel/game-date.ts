/**
 * ゲーム内の日時（WorldState.currentDate。ISO 8601 の文字列）の読み方と表示。
 * 端末のタイムゾーンに左右されないよう、Date で変換せずに文字どおりの日付と時刻を読む。
 */

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;

/** 書かれている日付の「月」（1〜12）。形が違えば null */
export function gameMonth(currentDate: string): number | null {
  const m = DATE_TIME.exec(currentDate);
  return m ? Number(m[2]) : null;
}

/** 書かれている時刻の「時」。形が違えば null */
export function gameHour(currentDate: string): number | null {
  const m = DATE_TIME.exec(currentDate);
  return m ? Number(m[4]) : null;
}

/** 「2026年12月8日（火）18:40」の形（「1年」進めると日付が戻って見えないよう、年も出す）。形が違えばそのまま返す */
export function formatGameDate(currentDate: string): string {
  const m = DATE_TIME.exec(currentDate);
  if (!m) return currentDate;
  const [, y, mo, d, h, mi] = m;
  const weekday = WEEKDAYS[new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d))).getUTCDay()];
  return `${Number(y)}年${Number(mo)}月${Number(d)}日（${weekday}）${h}:${mi}`;
}

/** 日付の部分だけ（「2026年12月8日（火）」）。分岐の木の説明に使う */
export function formatGameDay(currentDate: string): string {
  const full = formatGameDate(currentDate);
  return full === currentDate ? currentDate : full.replace(/\d{2}:\d{2}$/, "");
}

/** 時間帯の呼び方（始まる時の大きい順。夜 19〜4時は場面の絵の夜と同じ境目） */
const TIME_OF_DAY: [fromHour: number, label: string][] = [
  [23, "深夜"],
  [19, "夜"],
  [16, "夕方"],
  [10, "昼"],
  [5, "朝"],
  [0, "深夜"],
];

/**
 * 描写に渡す「12月5日（土）の朝」の形。形が違えば null。
 * AIに ISO の日時を渡すと、日付どうしで経過を計算し直して誤るため、年・時刻の数字は入れない（経過は describeElapsed）。
 * 曜日はゲーム内の日付から計算して入れる（土日に講義がある場面にしないため。祝日は判定しない。設計書 2026-12-19 試遊の修正 10）
 */
export function describeGameTime(currentDate: string): string | null {
  const m = DATE_TIME.exec(currentDate);
  if (!m) return null;
  const hour = Number(m[4]);
  const label = TIME_OF_DAY.find(([from]) => hour >= from)?.[1] ?? "深夜";
  const weekday = WEEKDAYS[new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay()];
  return `${Number(m[2])}月${Number(m[3])}日（${weekday}）の${label}`;
}
