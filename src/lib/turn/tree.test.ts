import { describe, expect, it } from "vitest";
import type { WorldNodeSummary } from "@/lib/screen-api";
import { bannerFor, buildTreeLayout, latestNodeIdOf } from "./tree";

let clock = 0;
function node(id: string, parentId: string | null, turn: number, extra: Partial<WorldNodeSummary> = {}): WorldNodeSummary {
  clock += 1;
  return {
    id,
    parentId,
    turn,
    currentDate: "2026-12-08T18:40:00+09:00",
    eventTitle: null,
    choiceTaken: null,
    createdAt: new Date(Date.UTC(2026, 11, 6, 0, 0, clock)).toISOString(),
    ...extra,
  };
}

const at = (layout: ReturnType<typeof buildTreeLayout>, id: string) => {
  const p = layout.points.find((q) => q.id === id);
  if (!p) throw new Error(`点が無い：${id}`);
  return p;
};

describe("buildTreeLayout", () => {
  it("1本道は全部 y=0、x はターン", () => {
    const layout = buildTreeLayout([node("a", null, 0), node("b", "a", 1), node("c", "b", 2)]);
    expect(layout.points.map((p) => [p.id, p.x, p.y])).toEqual([
      ["a", 0, 0],
      ["b", 1, 0],
      ["c", 2, 0],
    ]);
    expect(layout.edges).toEqual([
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ]);
    expect(layout.width).toBe(3);
    expect(layout.height).toBe(1);
  });

  it("2本目の枝は y=1、親は分かれ目のターン", () => {
    const layout = buildTreeLayout([node("a", null, 0), node("b", "a", 1), node("c", "b", 2), node("d", "a", 1)]);
    expect(at(layout, "d")).toMatchObject({ x: 1, y: 1 });
    expect(layout.edges).toContainEqual({ from: "a", to: "d" });
    expect(layout.height).toBe(2);
  });

  it("深い分岐（枝の中でさらに分かれる）でも点が重ならない", () => {
    const nodes = [
      node("a", null, 0),
      node("b", "a", 1),
      node("c", "b", 2),
      node("d", "a", 1),
      node("e", "d", 2),
      node("f", "d", 2),
      node("g", "b", 2),
      node("h", "f", 3),
    ];
    const layout = buildTreeLayout(nodes);
    const keys = layout.points.map((p) => `${p.x},${p.y}`);
    expect(new Set(keys).size).toBe(nodes.length);
    expect(at(layout, "e").y).toBe(at(layout, "d").y);
    expect(at(layout, "h").y).toBe(at(layout, "f").y);
  });

  it("親が見つからない点があっても落ちない（根として扱う）", () => {
    const layout = buildTreeLayout([node("a", null, 0), node("x", "missing", 3)]);
    expect(layout.points).toHaveLength(2);
    expect(at(layout, "x").y).not.toBe(at(layout, "a").y);
  });

  it("説明は eventTitle、無ければ選んだ行動の文言、どちらも無ければ「はじまり」。日付は日付の部分", () => {
    const layout = buildTreeLayout([
      node("a", null, 0),
      node("b", "a", 1, { eventTitle: "見知らぬ着信" }),
      node("c", "b", 2, { choiceTaken: { type: "choice", choiceId: "x", label: "話しかける" } }),
      node("d", "c", 3, { choiceTaken: { type: "free_text", text: "走る" } }),
    ]);
    expect(layout.points.map((p) => p.label)).toEqual(["はじまり", "見知らぬ着信", "話しかける", "走る"]);
    expect(at(layout, "a").date).toBe("2026年12月8日（火）");
  });
});

describe("latestNodeIdOf", () => {
  it("別の枝にあっても createdAt が最大のもの", () => {
    const nodes = [node("a", null, 0), node("b", "a", 1), node("c", "b", 2), node("d", "a", 1)];
    expect(latestNodeIdOf(nodes)).toBe("d");
  });

  it("同じ createdAt なら配列の後ろ", () => {
    const same = "2026-12-06T00:00:00.000Z";
    expect(latestNodeIdOf([node("a", null, 0, { createdAt: same }), node("b", "a", 1, { createdAt: same })])).toBe("b");
  });
});

describe("bannerFor", () => {
  const nodes = [node("a", null, 0), node("b", "a", 1), node("c", "b", 2), node("d", "a", 1)];

  it("最新なら null、子があれば branch_point、別の枝の先なら other_tip", () => {
    expect(bannerFor("d", nodes)).toBeNull();
    expect(bannerFor("a", nodes)).toBe("branch_point");
    expect(bannerFor("b", nodes)).toBe("branch_point");
    expect(bannerFor("c", nodes)).toBe("other_tip");
  });
});
