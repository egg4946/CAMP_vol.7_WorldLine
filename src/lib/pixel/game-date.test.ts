import { describe, expect, it } from "vitest";
import { describeGameTime, formatGameDate, formatGameDay, gameHour, gameMonth } from "./game-date";

describe("gameMonth は文字どおりの月を返す", () => {
  it("タイムゾーンに関係なく、書かれている月を返す", () => {
    expect(gameMonth("2027-01-16T09:00:00+09:00")).toBe(1);
    expect(gameMonth("2026-12-31T23:59:00Z")).toBe(12);
  });

  it("形の違う文字なら null", () => {
    expect(gameMonth("12月8日")).toBeNull();
  });
});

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
  it("「2026年12月8日（火）18:40」の形にする（曜日は端末のタイムゾーンに左右されない）", () => {
    expect(formatGameDate("2026-12-08T18:40:00+09:00")).toBe("2026年12月8日（火）18:40");
    expect(formatGameDate("2026-12-06T00:05:00Z")).toBe("2026年12月6日（日）00:05");
  });

  it("年をまたいでも、日付が戻って見えない（「1年」進めると1日ずれることがあるため、年も出す）", () => {
    expect(formatGameDate("2028-01-20T09:00:00+09:00")).toBe("2028年1月20日（木）09:00");
    expect(formatGameDate("2029-01-19T09:00:00+09:00")).toBe("2029年1月19日（金）09:00");
  });

  it("形の違う文字はそのまま返す", () => {
    expect(formatGameDate("ある日")).toBe("ある日");
  });
});

describe("formatGameDay", () => {
  it("年を含む日付の部分だけ（時刻を除く）", () => {
    expect(formatGameDay("2026-12-08T18:40:00+09:00")).toBe("2026年12月8日（火）");
  });
});

describe("describeGameTime", () => {
  it("描写に渡す「12月5日（土）の朝」の形（年・時刻の数字は入れない。曜日はゲーム内の日付から。時間帯の境目は場面の絵の夜 19〜4時と合わせる）", () => {
    const cases: [string, string][] = [
      ["2026-12-05T05:00:00+09:00", "12月5日（土）の朝"],
      ["2026-12-05T09:59:00+09:00", "12月5日（土）の朝"],
      ["2026-12-05T10:00:00+09:00", "12月5日（土）の昼"],
      ["2026-12-05T16:00:00+09:00", "12月5日（土）の夕方"],
      ["2026-12-05T19:00:00+09:00", "12月5日（土）の夜"],
      ["2026-12-05T23:00:00+09:00", "12月5日（土）の深夜"],
      ["2027-01-06T04:59:00+09:00", "1月6日（水）の深夜"],
    ];
    for (const [iso, text] of cases) expect(describeGameTime(iso), iso).toBe(text);
  });

  it("形の違う文字は null", () => {
    expect(describeGameTime("ある日")).toBeNull();
  });
});
