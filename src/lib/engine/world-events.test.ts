import { describe, expect, it } from "vitest";
import { samplePersona, sampleState } from "./fixtures";
import { charactersFromPeople } from "./relations";
import type { WorldState } from "./schema";
import { seededRng } from "./scoring";
import { chooseWorldEventSeed, pickEventDay, shouldTriggerWorldEvent } from "./world-events";

/** 身近な人2人（タク・ミナ）を登場人物に加えた状態 */
function stateWithPeople(): WorldState {
  const s = sampleState();
  s.characters.push(...charactersFromPeople(samplePersona().people));
  return s;
}

function rate(state: WorldState, input: Parameters<typeof shouldTriggerWorldEvent>[1], n = 2000): number {
  const rng = seededRng(1);
  let hit = 0;
  for (let i = 0; i < n; i++) if (shouldTriggerWorldEvent(state, input, rng)) hit++;
  return hit / n;
}

describe("shouldTriggerWorldEvent", () => {
  const base = { actionLevel: "partial" as const, actionKind: "talk" as const };

  it("2000回抽選すると、1日進めたときの割合は0.2〜0.45、1年進めたときはそれより高い", () => {
    const s = sampleState();
    const day = rate(s, { ...base, days: 1 });
    expect(day).toBeGreaterThanOrEqual(0.2);
    expect(day).toBeLessThanOrEqual(0.45);
    expect(rate(s, { ...base, days: 365 })).toBeGreaterThan(day);
  });

  it("古い未解決の伏線があると、無いときより起きやすい", () => {
    const fresh = sampleState();
    const old = sampleState();
    old.turn = 12;
    const none = sampleState();
    none.threads = [];
    none.turn = 12;
    expect(rate(old, { ...base, days: 1 })).toBeGreaterThan(rate(none, { ...base, days: 1 }));
    expect(rate(old, { ...base, days: 1 })).toBeGreaterThan(rate(fresh, { ...base, days: 1 }));
  });

  it("reveal に成功したターンは、失敗したターンより起きにくい", () => {
    const s = sampleState();
    const success = rate(s, { days: 1, actionKind: "reveal", actionLevel: "success" });
    const failure = rate(s, { days: 1, actionKind: "reveal", actionLevel: "failure" });
    expect(success).toBeLessThan(failure);
  });
});

describe("chooseWorldEventSeed", () => {
  it("登録した人がいれば、選ばれる人物の7割以上が登録した人", () => {
    const s = stateWithPeople();
    const registered = new Set(s.characters.filter((c) => c.registeredPersonId !== null).map((c) => c.id));
    let total = 0;
    let hits = 0;
    for (let seed = 0; seed < 500; seed++) {
      const seedOut = chooseWorldEventSeed(s, samplePersona(), "action-t3", seededRng(seed));
      for (const id of seedOut.characterIds) {
        total++;
        if (registered.has(id)) hits++;
      }
    }
    expect(total).toBeGreaterThan(0);
    expect(hits / total).toBeGreaterThanOrEqual(0.7);
  });

  it("登録した人が2人以上いると withoutProtagonist=true のタネも出る。そのときの人物は登録した2人", () => {
    const s = stateWithPeople();
    const seeds = Array.from({ length: 300 }, (_, i) => chooseWorldEventSeed(s, samplePersona(), "action-t3", seededRng(i)));
    const friends = seeds.filter((x) => x.withoutProtagonist);
    expect(friends.length).toBeGreaterThan(0);
    expect(seeds.some((x) => !x.withoutProtagonist)).toBe(true);
    for (const f of friends) expect(f.characterIds).toHaveLength(2);
  });

  it("登録した人が0人なら、AIが作った人物から選び、withoutProtagonist にしない", () => {
    const s = sampleState();
    const ids = new Set(s.characters.map((c) => c.id));
    for (let seed = 0; seed < 100; seed++) {
      const x = chooseWorldEventSeed(s, { ...samplePersona(), people: [] }, "action-t3", seededRng(seed));
      expect(x.withoutProtagonist).toBe(false);
      for (const id of x.characterIds) expect(ids.has(id)).toBe(true);
    }
  });

  it("causeEventIds に行動の記録のIDを含み、伏線を選んだときはその伏線は未解決のもの", () => {
    const s = stateWithPeople();
    s.threads.push({ id: "th-done", description: "解決済み", originEventId: "ev-1", resolved: true });
    let sawThread = false;
    for (let seed = 0; seed < 100; seed++) {
      const x = chooseWorldEventSeed(s, samplePersona(), "action-t3", seededRng(seed));
      expect(x.causeEventIds).toContain("action-t3");
      if (x.threadId !== null) {
        sawThread = true;
        expect(x.threadId).toBe("th-1");
      }
    }
    expect(sawThread).toBe(true);
  });

  it("同じシードなら同じタネ", () => {
    const s = stateWithPeople();
    expect(chooseWorldEventSeed(s, samplePersona(), "a", seededRng(3))).toEqual(chooseWorldEventSeed(s, samplePersona(), "a", seededRng(3)));
  });
});

describe("pickEventDay", () => {
  it("0〜days の範囲", () => {
    const rng = seededRng(9);
    for (const days of [0, 0.25, 1, 7, 30, 365]) {
      for (let i = 0; i < 50; i++) {
        const d = pickEventDay(days, rng);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(days);
      }
    }
  });
});
