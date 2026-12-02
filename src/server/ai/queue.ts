export class QueueFullError extends Error {
  constructor() {
    super("AIが混み合っています。少し待ってから再試行してください。");
    this.name = "QueueFullError";
  }
}

type Waiter = { resolve: () => void; reject: (reason: unknown) => void };

/**
 * 同時実行数を制限する待ち行列。LLMへ同時にリクエストが重ならないようにする
 * （LM StudioはGPU1枚、Groqは無料枠のトークン上限があるため）。
 * - 待ちが上限を超えたら QueueFullError で即座に断る（無限に待たせない）
 * - signal が中断されたら、待っている間でも待ち行列から外して中断の理由で失敗する
 *
 * 注意：この制限はNext.jsのプロセス1つの中だけで効く。ホストと相方の開発サーバーが同じGroqの組織（APIキー）を使う場合、
 * 利用上限は2人の合計で数えられる。
 */
export class ConcurrencyQueue {
  #running = 0;
  readonly #waiting: Waiter[] = [];

  constructor(
    readonly maxConcurrency: number,
    readonly maxQueue: number,
  ) {}

  get running() {
    return this.#running;
  }

  get waiting() {
    return this.#waiting.length;
  }

  async #acquire(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.#running < this.maxConcurrency) {
      this.#running++;
      return;
    }
    if (this.#waiting.length >= this.maxQueue) throw new QueueFullError();
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = {
        resolve: () => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        },
        reject,
      };
      const onAbort = () => {
        const i = this.#waiting.indexOf(waiter);
        if (i !== -1) this.#waiting.splice(i, 1);
        reject(signal?.reason);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#waiting.push(waiter);
    });
  }

  #release(): void {
    const next = this.#waiting.shift();
    if (next) {
      // 実行枠をそのまま次の待ちへ引き継ぐ
      next.resolve();
    } else {
      this.#running--;
    }
  }

  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.#acquire(signal);
    try {
      return await task();
    } finally {
      this.#release();
    }
  }

  /** ストリーム用：枠を確保し、ストリームを最後まで読み終えた（または中断・失敗した）ら枠を返す */
  async *runStream<T>(start: () => AsyncIterable<T>, signal?: AbortSignal): AsyncGenerator<T> {
    await this.#acquire(signal);
    try {
      yield* start();
    } finally {
      this.#release();
    }
  }
}
