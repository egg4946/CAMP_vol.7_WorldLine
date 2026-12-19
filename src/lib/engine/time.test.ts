import { describe, expect, it } from "vitest";
import { sampleState } from "./fixtures";
import { WorldState } from "./schema";
import { addDays, advanceTime, describeElapsed, localHour, sameLocalDay, skipDays } from "./time";

/** 状態の数値をすべて並べる（主人公の数値・信頼・親しさ） */
function numbers(state: WorldState): number[] {
  return [
    ...Object.values(state.protagonist.stats),
    ...state.characters.map((c) => c.trust),
    ...state.bonds.map((b) => b.closeness),
  ];
}

function withAll(value: number): WorldState {
  const s = sampleState();
  s.protagonist.stats = { stamina: value, morale: value, reputation: value, mastery: value };
  for (const c of s.characters) c.trust = value;
  for (const b of s.bonds) b.closeness = value;
  return s;
}

describe("skipDays", () => {
  it("hours → 0.25、day → 1、week → 7、month → 30、year → 365", () => {
    expect([skipDays("hours"), skipDays("day"), skipDays("week"), skipDays("month"), skipDays("year")]).toEqual([0.25, 1, 7, 30, 365]);
  });
});

describe("addDays", () => {
  it("時差の表記を保ったまま日付を進める", () => {
    expect(addDays("2026-12-05T09:00:00+09:00", 1)).toBe("2026-12-06T09:00:00+09:00");
    expect(addDays("2026-12-05T09:00:00+09:00", 0.25)).toBe("2026-12-05T15:00:00+09:00");
    expect(addDays("2026-12-31T20:00:00+09:00", 365)).toBe("2027-12-31T20:00:00+09:00");
    expect(addDays("2026-12-05T09:00:00Z", 7)).toBe("2026-12-12T09:00:00Z");
  });
});

describe("advanceTime", () => {
  it("日付・ターン・履歴を変えない", () => {
    const s = withAll(10);
    const next = advanceTime(s, 30);
    expect(next.turn).toBe(s.turn);
    expect(next.currentDate).toBe(s.currentDate);
    expect(next.eventHistory).toEqual(s.eventHistory);
    expect(numbers(next)).not.toEqual(numbers(s));
  });

  it("0日なら状態は同じ", () => {
    const s = withAll(10);
    expect(advanceTime(s, 0)).toEqual(s);
  });

  it("365日進めても、初期値0と100のどちらからでも、すべての数値が5〜95に収まる整数（信頼は下がるだけなので、0からは上がらない）", () => {
    for (const start of [0, 100]) {
      const next = WorldState.parse(advanceTime(withAll(start), 365));
      if (start === 0) {
        for (const c of next.characters) expect(c.trust).toBe(0);
        next.characters = [];
      }
      for (const n of numbers(next)) {
        expect(Number.isInteger(n)).toBe(true);
        expect(n).toBeGreaterThanOrEqual(5);
        expect(n).toBeLessThanOrEqual(95);
      }
    }
  });

  it("体力と気力は、休むほど中間へ戻る（1週間で、0からの回復が目に見える）", () => {
    const next = advanceTime(withAll(0), 7);
    expect(next.protagonist.stats.stamina).toBeGreaterThanOrEqual(15);
    expect(next.protagonist.stats.morale).toBeGreaterThanOrEqual(15);
  });

  it("100日を1回進めた結果と、50日を2回進めた結果の差が小さい（各数値で±3以内）", () => {
    for (const start of [0, 100, 30]) {
      const once = numbers(advanceTime(withAll(start), 100));
      const twice = numbers(advanceTime(advanceTime(withAll(start), 50), 50));
      once.forEach((n, i) => expect(Math.abs(n - twice[i])).toBeLessThanOrEqual(3));
    }
  });

  it("短いターンを積み重ねても経過が効く：1日ずつ30回進めた結果は、30日を一度に進めた結果に近い（ゆっくり動く数値も止まらない）", () => {
    const start = () => {
      const st = withAll(90);
      st.protagonist.stats.mastery = 10;
      st.bonds[0].closeness = 60;
      return st;
    };
    let stepped = start();
    for (let i = 0; i < 30; i++) {
      // runTurn と同じく、ターンごとに日付が進む
      stepped = { ...advanceTime(stepped, 1), currentDate: addDays(stepped.currentDate, 1) };
    }
    const once = advanceTime(start(), 30);
    const slow = (st: WorldState) => [st.protagonist.stats.reputation, st.protagonist.stats.mastery, ...st.characters.map((c) => c.trust), st.bonds[0].closeness];
    const a = slow(stepped);
    const b = slow(once);
    const s0 = slow(start());
    a.forEach((n, i) => {
      expect(n, `index ${i}`).not.toBe(s0[i]);
      expect(Math.abs(n - b[i]), `index ${i}: ${n} vs ${b[i]}`).toBeLessThanOrEqual(3);
    });
  });

  it("信頼は、50より高いときだけゆっくり下がり、50以下は変わらない（会っていない人の信頼は上がらない。設計書 2026-12-19 試遊2回目 8）", () => {
    const s = sampleState();
    s.characters = s.characters.slice(0, 1);
    s.characters.push({ ...s.characters[0], id: "npc-50" }, { ...s.characters[0], id: "npc-40" });
    [80, 50, 40].forEach((t, i) => (s.characters[i].trust = t));
    for (const days of [1, 30, 365]) {
      const next = advanceTime(s, days);
      expect(next.characters[0].trust).toBeLessThanOrEqual(80);
      expect(next.characters[0].trust).toBeGreaterThanOrEqual(50);
      expect(next.characters[1].trust).toBe(50);
      expect(next.characters[2].trust).toBe(40);
    }
    expect(advanceTime(s, 30).characters[0].trust).toBeLessThan(80);
  });

  it("同じ状態・同じ日数なら、結果は同じ（再現できる）", () => {
    expect(advanceTime(withAll(10), 3)).toEqual(advanceTime(withAll(10), 3));
  });

  it("元の状態を変えない", () => {
    const s = withAll(0);
    advanceTime(s, 30);
    expect(s.protagonist.stats.stamina).toBe(0);
  });
});

describe("describeElapsed", () => {
  it("実際に進んだ日数を、描写にそのまま使える言葉にする（上位2つの単位まで。残りがあれば「約」）", () => {
    const cases: [number, string][] = [
      [0, "時間はほとんど進んでいない"],
      [-1, "時間はほとんど進んでいない"],
      [0.25, "6時間"],
      [1, "1日"],
      [2.25, "2日と6時間"],
      [7, "1週間"],
      [9, "1週間と2日"],
      [30, "1か月"],
      [365, "1年"],
      [400, "約1年と1か月"],
    ];
    for (const [days, text] of cases) expect(describeElapsed(days), String(days)).toBe(text);
  });
});

describe("localHour・sameLocalDay（文字どおりに読む）", () => {
  it("時刻と日付を、時差を変換せずに読む", () => {
    expect(localHour("2026-12-21T03:00:00+09:00")).toBe(3);
    expect(localHour("壊れた値")).toBeNull();
    expect(sameLocalDay("2026-12-21T03:00:00+09:00", "2026-12-21T23:00:00+09:00")).toBe(true);
    expect(sameLocalDay("2026-12-21T23:00:00+09:00", "2026-12-22T00:00:00+09:00")).toBe(false);
  });
});
