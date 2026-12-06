import { describe, expect, it } from "vitest";
import { memoryStore } from "@/lib/browser-storage";
import { clearPending, loadPending, newPending, savePending, toAdvanceInput } from "./pending";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe("pending", () => {
  it("newPending：uuid を渡さなければ crypto.randomUUID の値（UUID の形）", () => {
    expect(newPending("w1", "n1", { type: "choice", choiceId: "c1" }, "day").requestId).toMatch(UUID);
  });

  it("保存した一式を読み戻すと同じ（timeSkip の初期値 day も入っている）", () => {
    const store = memoryStore();
    const p = newPending("w1", "n1", { type: "free_text", text: "走る" }, "day", () => "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b");
    savePending(store, p);
    const loaded = loadPending(store, "w1", "n1");
    expect(loaded).toEqual(p);
    expect(loaded?.timeSkip).toBe("day");
    expect(toAdvanceInput(p)).toEqual({ worldId: "w1", nodeId: "n1", body: { requestId: p.requestId, action: p.action, timeSkip: "day" } });
  });

  it("別のターンでは null、壊れた値は null、clear のあとは null", () => {
    const store = memoryStore();
    const p = newPending("w1", "n1", { type: "choice", choiceId: "c1" }, "week");
    savePending(store, p);
    expect(loadPending(store, "w1", "n2")).toBeNull();
    expect(loadPending(store, "w2", "n1")).toBeNull();
    expect(loadPending(store, "w1", "n1")).not.toBeNull();
    clearPending(store, p.requestId);
    expect(loadPending(store, "w1", "n1")).toBeNull();
    store.set("wl.pendingAdvance", "{broken");
    expect(loadPending(store, "w1", "n1")).toBeNull();
  });

  it("clearPending は requestId が一致するときだけ消す（別のターンの一式を、古い画面の完了で消さない）", () => {
    const store = memoryStore();
    const a = newPending("w1", "nA", { type: "choice", choiceId: "c1" }, "day");
    const b = newPending("w1", "nB", { type: "choice", choiceId: "c2" }, "day");
    savePending(store, b);
    clearPending(store, a.requestId);
    expect(loadPending(store, "w1", "nB")).toEqual(b);
    clearPending(store, b.requestId);
    expect(loadPending(store, "w1", "nB")).toBeNull();
  });
});
