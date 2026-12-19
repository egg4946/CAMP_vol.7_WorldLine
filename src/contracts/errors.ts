import { z } from "zod";

/**
 * APIが返すエラーコードと、それに対応するHTTPステータス。
 * エラーコードを追加・変更したら OpenAPI を再生成すること（npm run openapi）。
 */
export const ERROR_STATUS = {
  VALIDATION_ERROR: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
  REQUEST_IN_PROGRESS: 409,
  CONSENT_REQUIRED: 428,
  AI_BUSY: 429,
  INTERNAL_ERROR: 500,
  AI_INVALID_OUTPUT: 502,
  AI_UNAVAILABLE: 503,
  AI_TIMEOUT: 504,
} as const;

export const ErrorCode = z
  .enum(Object.keys(ERROR_STATUS) as [keyof typeof ERROR_STATUS, ...(keyof typeof ERROR_STATUS)[]])
  .meta({
    id: "ErrorCode",
    description: [
      "VALIDATION_ERROR(400): リクエストが契約に合わない",
      "NOT_FOUND(404): リソースが存在しない、または他のプレイヤーのもの",
      "CONFLICT(409): 現在の状態では実行できない（例：存在しない選択肢を選んだ、同じ requestId で内容が違う）。再試行しても直らない",
      "REQUEST_IN_PROGRESS(409): 同じ requestId の処理が進行中。数秒待って同じ requestId で再試行してよい",
      "CONSENT_REQUIRED(428): 同意した送り先の版（x-worldline-consent）が無い、または今のAIの送り先と違う。何も処理していない。今の送り先の説明で同意し直してから送り直す",
      "AI_BUSY(429): AIの待ち行列が満杯、またはAIサービスの利用上限に達した",
      "INTERNAL_ERROR(500): サーバー内部のエラー",
      "AI_INVALID_OUTPUT(502): AIの出力を検証できなかった",
      "AI_UNAVAILABLE(503): LLMに接続できない・認証に失敗した・モデルを使えない",
      "AI_TIMEOUT(504): AI処理が制限時間を超えた",
    ].join("\n"),
  });
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ApiErrorBody = z
  .object({
    code: ErrorCode,
    /** ユーザーに表示してよい日本語のメッセージ */
    message: z.string(),
    /** 検証エラーの詳細など（開発用。画面の分岐には使わない） */
    details: z.unknown().optional(),
  })
  .meta({ id: "ApiErrorBody" });
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

export const ErrorResponse = z.object({ error: ApiErrorBody }).meta({ id: "ErrorResponse" });
export type ErrorResponse = z.infer<typeof ErrorResponse>;

/** 全エンドポイントが返しうるエラー（VALIDATION_ERRORは入力があるエンドポイントだけ。openapi.ts の errorCodesOf 参照） */
export const COMMON_ERRORS = ["VALIDATION_ERROR", "INTERNAL_ERROR"] as const satisfies readonly ErrorCode[];
