import { describe, expect, it } from "vitest";
import { memoryStore, type KeyValueStore } from "@/lib/browser-storage";
import { TOUR_TEXT } from "@/lib/copy";
import { availableTourSteps, hasSeenTour, markTourSeen, placeBubble, resolveTourTarget, TOUR_STEPS } from "./tour";

describe("resolveTourTarget", () => {
  it("数値と分岐の木は、PCとスマホで指すものが変わる", () => {
    expect(resolveTourTarget("stats", "desktop")).toBe("stats-panel");
    expect(resolveTourTarget("stats", "mobile")).toBe("stats-line");
    expect(resolveTourTarget("tree", "desktop")).toBe("tree-panel");
    expect(resolveTourTarget("tree", "mobile")).toBe("tree-dock");
    expect(resolveTourTarget("time", "mobile")).toBe("time");
  });
});

describe("availableTourSteps", () => {
  it("指すものが無い段は飛ばす（順番は保つ）", () => {
    const exists = (t: string) => t !== "tree-dock";
    expect(availableTourSteps("mobile", exists)).toEqual(["story", "time", "choices", "stats"]);
  });

  it("全部あれば設計書の順", () => {
    expect(availableTourSteps("desktop", () => true)).toEqual(["story", "time", "choices", "stats", "tree"]);
  });
});

describe("見た印", () => {
  it("見た印を保存して読める", () => {
    const store = memoryStore();
    expect(hasSeenTour(() => store)).toBe(false);
    markTourSeen(() => store);
    expect(store.get("wl.tutorial.turnTour")).toBe("seen");
    expect(hasSeenTour(() => store)).toBe(true);
  });

  it("器の読み書きが例外を投げても落ちない（見ていない扱い）", () => {
    const broken: KeyValueStore = {
      get: () => {
        throw new Error("x");
      },
      set: () => {
        throw new Error("x");
      },
      remove: () => {},
    };
    expect(hasSeenTour(() => broken)).toBe(false);
    expect(() => markTourSeen(() => broken)).not.toThrow();
  });

  it("器を取り出すこと自体が例外を投げても落ちない", () => {
    const throwing = (): KeyValueStore => {
      throw new Error("SecurityError");
    };
    expect(hasSeenTour(throwing)).toBe(false);
    expect(() => markTourSeen(throwing)).not.toThrow();
  });
});

describe("placeBubble", () => {
  const viewport = { width: 400, height: 800 };
  const bubble = { width: 300, height: 120 };

  it("下に入れば下に置く", () => {
    expect(placeBubble({ target: { top: 100, left: 20, width: 360, height: 200 }, viewport, bubble, margin: 12 })).toEqual({
      top: 312,
      left: 20,
      side: "below",
    });
  });

  it("下に入らず上に入れば上に置く", () => {
    expect(placeBubble({ target: { top: 600, left: 20, width: 360, height: 150 }, viewport, bubble, margin: 12 })).toEqual({
      top: 468,
      left: 20,
      side: "above",
    });
  });

  it("上にも下にも入らなければ、見えている部分の中で画面に収める", () => {
    const r = placeBubble({ target: { top: -500, left: 20, width: 360, height: 2000 }, viewport, bubble, margin: 12 });
    expect(r.side).toBe("inside");
    expect(r.top).toBeGreaterThanOrEqual(12);
    expect(r.top + bubble.height).toBeLessThanOrEqual(800 - 12);
  });

  it("指すものが画面の上へ完全に出ていても、吹き出しは画面の中に置く", () => {
    const r = placeBubble({ target: { top: -900, left: 20, width: 360, height: 200 }, viewport, bubble, margin: 12 });
    expect(r.top).toBeGreaterThanOrEqual(12);
    expect(r.top + bubble.height).toBeLessThanOrEqual(800 - 12);
  });

  it("指すものが画面の下へ完全に出ていても、吹き出しは画面の中に置く", () => {
    const r = placeBubble({ target: { top: 1500, left: 20, width: 360, height: 200 }, viewport, bubble, margin: 12 });
    expect(r.top).toBeGreaterThanOrEqual(12);
    expect(r.top + bubble.height).toBeLessThanOrEqual(800 - 12);
  });

  it("左右は画面の中に収める", () => {
    expect(placeBubble({ target: { top: 100, left: 350, width: 40, height: 40 }, viewport, bubble, margin: 12 }).left).toBe(88);
  });
});

describe("TOUR_TEXT", () => {
  it("全部の段に文言がある", () => {
    for (const s of TOUR_STEPS) expect(TOUR_TEXT[s].length).toBeGreaterThan(0);
  });
});
