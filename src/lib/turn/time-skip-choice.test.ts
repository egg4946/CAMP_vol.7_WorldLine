import { describe, expect, it } from "vitest";
import { memoryStore } from "@/lib/browser-storage";
import { loadTimeSkip, saveTimeSkip } from "./time-skip-choice";

describe("進める時間の選択の引き継ぎ", () => {
  it("まだ選んでいなければ初期値の day", () => {
    expect(loadTimeSkip(memoryStore(), "w1")).toBe("day");
  });

  it("選んだ値を、同じ世界線の次のターンで読み戻せる", () => {
    const store = memoryStore();
    saveTimeSkip(store, "w1", "week");
    expect(loadTimeSkip(store, "w1")).toBe("week");
  });

  it("別の世界線には引き継がない", () => {
    const store = memoryStore();
    saveTimeSkip(store, "w1", "year");
    expect(loadTimeSkip(store, "w2")).toBe("day");
  });

  it("壊れた値は day に戻す", () => {
    const store = memoryStore();
    store.set("wl.timeSkip", "{壊れた");
    expect(loadTimeSkip(store, "w1")).toBe("day");
    store.set("wl.timeSkip", JSON.stringify({ worldId: "w1", timeSkip: "century" }));
    expect(loadTimeSkip(store, "w1")).toBe("day");
  });
});
