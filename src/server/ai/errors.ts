/** AI処理のエラー。コード名はAPIのエラーコード（src/contracts/errors.ts）と一致させている */
export type AiErrorCode = "AI_UNAVAILABLE" | "AI_TIMEOUT" | "AI_INVALID_OUTPUT" | "AI_BUSY";

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AiError";
  }
}
