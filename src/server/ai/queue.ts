export class QueueFullError extends Error {
  constructor() {
    super("AIが混み合っています。少し待ってから再試行してください。");
    this.name = "QueueFullError";
  }
}

/**
 * 同時実行数を制限する待ち行列。GPU1枚のLM Studioへ同時にリクエストが重ならないようにする。
 * 待ちが上限を超えたら QueueFullError で即座に断る（無限に待たせない）。
 */
export class ConcurrencyQueue {
  #running = 0;
  readonly #waiting: Array<() => void> = [];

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

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.#running >= this.maxConcurrency) {
      if (this.#waiting.length >= this.maxQueue) throw new QueueFullError();
      await new Promise<void>((resolve) => this.#waiting.push(resolve));
    } else {
      this.#running++;
    }
    try {
      return await task();
    } finally {
      const next = this.#waiting.shift();
      if (next) {
        // 実行枠をそのまま次の待ちへ引き継ぐ
        next();
      } else {
        this.#running--;
      }
    }
  }

  /**
   * ストリーミング用：枠を確保し、ストリームを最後まで読み終えた（または中断した）ら枠を返す。
   */
  async *runStream<T>(start: () => AsyncIterable<T>): AsyncGenerator<T> {
    let release!: () => void;
    const done = new Promise<void>((resolve) => (release = resolve));
    let started!: () => void;
    const acquired = new Promise<void>((resolve) => (started = resolve));
    const slot = this.run(async () => {
      started();
      await done;
    });
    // 待ち行列が満杯なら、ここで QueueFullError が投げられる
    await Promise.race([acquired, slot]);
    try {
      yield* start();
    } finally {
      release();
      await slot;
    }
  }
}
