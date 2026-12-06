import { describe, expect, it } from "vitest";
import { formatGameDate, gameHour } from "./game-date";

describe("gameHour は文字どおりの時刻を返す", () => {
  it("タイムゾーンの付いた日時でも、書かれている時刻を返す", () => {
    expect(gameHour("2026-12-08T18:40:00+09:00")).toBe(18);
    expect(gameHour("2026-12-08T23:10:00Z")).toBe(23);
    expect(gameHour("2026-12-08T04:59:00")).toBe(4);
  });

  it("形の違う文字なら null", () => {
    expect(gameHour("12月8日")).toBeNull();
    expect(gameHour("")).toBeNull();
  });
});

describe("formatGameDate", () => {
  it("「12月8日（火）18:40」の形にする（曜日は端末のタイムゾーンに左右されない）", () => {
    expect(formatGameDate("2026-12-08T18:40:00+09:00")).toBe("12月8日（火）18:40");
    expect(formatGameDate("2026-12-06T00:05:00Z")).toBe("12月6日（日）00:05");
  });

  it("形の違う文字はそのまま返す", () => {
    expect(formatGameDate("ある日")).toBe("ある日");
  });
});
