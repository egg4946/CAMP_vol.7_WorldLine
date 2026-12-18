import { describe, expect, it } from "vitest";
import { PREMISE_EXAMPLES } from "@/lib/copy";
import { createPremiseDeck, pickPremises } from "./pick";

const pool = ["a", "b", "c", "d", "e", "f", "g", "h"];

describe("pickPremises", () => {
  it("候補から重ならずに指定の数を選ぶ", () => {
    for (let n = 0; n < 50; n++) {
      const picked = pickPremises(pool, 6);
      expect(picked).toHaveLength(6);
      expect(new Set(picked).size).toBe(6);
      for (const p of picked) expect(pool).toContain(p);
    }
  });

  it("乱数を渡すと、その乱数で決まる（同じ乱数なら同じ並び）", () => {
    const fixed = () => 0;
    expect(pickPremises(pool, 3, fixed)).toEqual(pickPremises(pool, 3, fixed));
  });

  it("候補が足りなければ、ある分だけ返す。元の配列は変えない", () => {
    const small = ["x", "y"];
    expect(new Set(pickPremises(small, 6))).toEqual(new Set(small));
    expect(small).toEqual(["x", "y"]);
  });

  it("毎回同じ6つにはならない（全候補が出うる）", () => {
    const seen = new Set<string>();
    for (let n = 0; n < 200; n++) for (const p of pickPremises(PREMISE_EXAMPLES, 6)) seen.add(p);
    expect(seen.size).toBe(PREMISE_EXAMPLES.length);
  });
});

describe("createPremiseDeck", () => {
  it("購読する前は先頭の数個、購読するたびに選び直して知らせる。読むたびに同じ配列を返す", () => {
    let r = 0;
    const deck = createPremiseDeck(pool, 3, () => (r = (r + 0.37) % 1));
    expect(deck.current()).toEqual(["a", "b", "c"]);
    expect(deck.current()).toBe(deck.initial());
    let notified = 0;
    deck.subscribe(() => notified++);
    const first = deck.current();
    expect(notified).toBe(1);
    expect(first).toHaveLength(3);
    expect(deck.current()).toBe(first);
    deck.subscribe(() => notified++);
    expect(notified).toBe(2);
    expect(deck.current()).not.toBe(first);
  });
});
