import { ERROR_STATUS, type ApiErrorBody, type ErrorCode } from "@/contracts/errors";
import { AiError } from "@/server/ai/errors";

/**
 * APIで返すエラー。ハンドラーの中ではこれを投げる（Responseを直接作らない）。
 * 投げてよいコードは、契約（endpoints.ts）の errors に書いたものだけ。
 */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }

  get status(): number {
    return ERROR_STATUS[this.code];
  }

  toBody(): ApiErrorBody {
    return {
      code: this.code,
      message: this.message,
      ...(this.details === undefined ? {} : { details: this.details }),
    };
  }
}

/** どんな例外も ApiError に変換する（AIのエラーはコードをそのまま引き継ぐ） */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof AiError) return new ApiError(error.code, error.message);
  console.error("想定外のエラー", error);
  return new ApiError("INTERNAL_ERROR", "サーバーでエラーが発生しました。");
}
