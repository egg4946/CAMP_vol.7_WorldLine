import { describe, expect, it } from "vitest";
import { ConcurrencyQueue, QueueFullError } from "./queue";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("ConcurrencyQueue", () => {
  it("同時実行数を超えない", async () => {
    const queue = new ConcurrencyQueue(1, 10);
    let active = 0;
    let maxActive = 0;
    const task = async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await sleep(5);
      active--;
    };
    await Promise.all([queue.run(task), queue.run(task), queue.run(task)]);
    expect(maxActive).toBe(1);
    expect(queue.running).toBe(0);
  });

  it("待ちが上限を超えたら即座に断る", async () => {
    const queue = new ConcurrencyQueue(1, 1);
    const first = queue.run(() => sleep(20));
    const second = queue.run(() => sleep(1));
    await expect(queue.run(() => sleep(1))).rejects.toBeInstanceOf(QueueFullError);
    await Promise.all([first, second]);
  });

  it("待っている間に中断されたら、待ち行列から外れて失敗する（後ろの待ちは進む）", async () => {
    const queue = new ConcurrencyQueue(1, 5);
    const first = queue.run(() => sleep(30));
    const controller = new AbortController();
    const cancelled = queue.run(async () => "should not run", controller.signal);
    const third = queue.run(async () => "third");
    expect(queue.waiting).toBe(2);
    controller.abort(new Error("timeout"));
    await expect(cancelled).rejects.toThrow("timeout");
    expect(queue.waiting).toBe(1);
    await first;
    expect(await third).toBe("third");
    expect(queue.running).toBe(0);
  });

  it("すでに中断された signal では実行しない", async () => {
    const queue = new ConcurrencyQueue(1, 1);
    await expect(queue.run(async () => 1, AbortSignal.abort(new Error("gone")))).rejects.toThrow("gone");
    expect(queue.running).toBe(0);
  });

  it("ストリームを読み終えたら枠を返す", async () => {
    const queue = new ConcurrencyQueue(1, 1);
    async function* gen() {
      yield "a";
      yield "b";
    }
    const out: string[] = [];
    for await (const chunk of queue.runStream(gen)) out.push(chunk);
    expect(out).toEqual(["a", "b"]);
    expect(queue.running).toBe(0);
  });

  it("ストリームの途中で抜けても、失敗しても枠を返す", async () => {
    const queue = new ConcurrencyQueue(1, 1);
    async function* gen() {
      yield 1;
      yield 2;
    }
    for await (const n of queue.runStream(gen)) if (n === 1) break;
    expect(queue.running).toBe(0);

    async function* failing() {
      yield 1;
      throw new Error("boom");
    }
    await expect(
      (async () => {
        for await (const _ of queue.runStream(failing)) void _;
      })(),
    ).rejects.toThrow("boom");
    expect(queue.running).toBe(0);
  });
});
