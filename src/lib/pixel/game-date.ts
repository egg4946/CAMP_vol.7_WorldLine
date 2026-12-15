/**
 * ゲーム内の日時（WorldState.currentDate。ISO 8601 の文字列）の読み方と表示。
 * 端末のタイムゾーンに左右されないよう、Date で変換せずに文字どおりの日付と時刻を読む。
 */

const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/;
const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;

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
