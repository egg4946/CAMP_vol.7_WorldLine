/** AI処理のエラー。コード名はAPIのエラーコード（src/contracts/errors.ts）と一致させている */
export type AiErrorCode = "AI_UNAVAILABLE" | "AI_TIMEOUT" | "AI_INVALID_OUTPUT" | "AI_BUSY";

export class AiError extends Error {
  /** AI_BUSY（利用上限）で、サービスが待つ秒数を返したときだけその値（小数もある）。それ以外は null */
  readonly retryAfterSeconds: number | null;

  constructor(
    readonly code: AiErrorCode,
    message: string,
    options?: { cause?: unknown; retryAfterSeconds?: number | null },
  ) {
    super(message, options);
    this.name = "AiError";
    this.retryAfterSeconds = options?.retryAfterSeconds ?? null;
  }
}
