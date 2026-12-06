import { describe, expect, it } from "vitest";
import { createLatestRequest } from "./latest-request";

/** 応答を保留できる偽のAI（Groq を待たずに、遅れて返る応答を作る） */
function heldCall<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** 画面がする「呼んで、止められていなければ反映する」 */
async function callAndApply<T>(signal: AbortSignal, call: Promise<T>, apply: (value: T) => void) {
  const value = await call;
  if (!signal.aborted) apply(value);
}

describe("createLatestRequest", () => {
  it("新しく始めると、前の呼び出しの signal は止まる", () => {
    const latest = createLatestRequest();
    const first = latest.start();
    const second = latest.start();
    expect(first.aborted).toBe(true);
    expect(second.aborted).toBe(false);
  });

  it("画面を離れる（abort）と、今の呼び出しも止まる", () => {
    const latest = createLatestRequest();
    const signal = latest.start();
    latest.abort();
    expect(signal.aborted).toBe(true);
  });

  it("離れたあとに遅れて返った応答は反映しない", async () => {
    const latest = createLatestRequest();
    const held = heldCall<string>();
    const applied: string[] = [];
    const signal = latest.start();
    const running = callAndApply(signal, held.promise, (v) => applied.push(v));
    latest.abort();
    held.resolve("古い提案");
    await running;
    expect(applied).toEqual([]);
  });

  it("あとから始めた呼び出しだけが反映され、先に始めた遅い応答は上書きしない", async () => {
    const latest = createLatestRequest();
    const slow = heldCall<string>();
    const fast = heldCall<string>();
    const applied: string[] = [];
    const first = callAndApply(latest.start(), slow.promise, (v) => applied.push(v));
    const second = callAndApply(latest.start(), fast.promise, (v) => applied.push(v));
    fast.resolve("新しい提案");
    await second;
    slow.resolve("古い提案");
    await first;
    expect(applied).toEqual(["新しい提案"]);
  });
});
