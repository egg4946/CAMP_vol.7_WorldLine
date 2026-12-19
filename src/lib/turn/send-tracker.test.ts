import { describe, expect, it } from "vitest";
import { createSendTracker, showPendingNotice } from "./send-tracker";

describe("createSendTracker", () => {
  it("今の送信だけが解除できる（古い送信の終わりは新しい送信を解除しない）", () => {
    const t = createSendTracker();
    const a = t.start();
    const b = t.start();
    expect(t.finish(a)).toBe(false);
    expect(t.current).toBe(b);
    expect(t.finish(b)).toBe(true);
    expect(t.current).toBeNull();
  });

  it("reset で送っていない状態に戻り、古い送信の finish は何もしない", () => {
    const t = createSendTracker();
    const a = t.start();
    t.reset();
    expect(t.current).toBeNull();
    expect(t.finish(a)).toBe(false);
    const b = t.start();
    expect(b).not.toBe(a);
    expect(t.finish(a)).toBe(false);
    expect(t.current).toBe(b);
  });
});

describe("showPendingNotice", () => {
  it("送っている間は出さない", () => {
    expect(showPendingNotice({ pending: true, phase: "idle", sending: true })).toBe(false);
  });
  it("送っていない・idle・保存した一式あり なら出す", () => {
    expect(showPendingNotice({ pending: true, phase: "idle", sending: false })).toBe(true);
  });
  it("running・保存した一式なし なら出さない", () => {
    expect(showPendingNotice({ pending: true, phase: "running", sending: false })).toBe(false);
    expect(showPendingNotice({ pending: false, phase: "idle", sending: false })).toBe(false);
  });
});
