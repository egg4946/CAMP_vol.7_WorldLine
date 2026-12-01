/**
 * API契約の「型」を定義する。各エンドポイントはこの形で endpoints.ts に1つずつ登録する。
 * - サーバー（src/server/http/route.ts）は、入力と出力をこの定義で必ず検証する
 * - クライアント（src/lib/api/client.ts）は、URLの組み立てとレスポンスの検証にこの定義を使う
 * - OpenAPI（docs/openapi.json）はこの定義から自動生成する（手で書かない）
 */
import type { z } from "zod";
import { COMMON_ERRORS, type ErrorCode } from "./errors";

export type HttpMethod = "get" | "post" | "patch" | "delete";

type JsonResponse = {
  kind: "json";
  status: 200 | 201;
  schema: z.ZodType;
  description: string;
};

/** Server-Sent Events。各イベントの `data:` 行が schema に従うJSONになる */
type SseResponse = {
  kind: "sse";
  status: 200;
  schema: z.ZodType;
  description: string;
};

export type EndpointDefinition = {
  /** endpoints.ts のキーと同じ値（operationIdになる） */
  id: string;
  method: HttpMethod;
  /** OpenAPI形式のパス。パスパラメータは {name}。Next.jsでは src/app/<path>/route.ts の [name] に対応 */
  path: `/api/${string}`;
  tag: string;
  summary: string;
  description?: string;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  response: JsonResponse | SseResponse;
  /**
   * 成功以外に返しうるエラー。INTERNAL_ERROR は全エンドポイントに、
   * VALIDATION_ERROR は入力（params/query/body）があるエンドポイントに自動で追加される
   */
  errors: readonly ErrorCode[];
};

export function defineEndpoint<const E extends EndpointDefinition>(endpoint: E): E {
  return endpoint;
}

/** このエンドポイントが返しうるエラーコード（共通エラーを含む）。入力がある場合だけ VALIDATION_ERROR を含む */
export function errorCodesOf(e: EndpointDefinition): ErrorCode[] {
  const hasInput = Boolean(e.params || e.query || e.body);
  const common = COMMON_ERRORS.filter((c) => c !== "VALIDATION_ERROR" || hasInput);
  return [...new Set<ErrorCode>([...common, ...e.errors])];
}

// ───── 型ヘルパー（サーバー・クライアント共通） ─────

type InferOr<S, Fallback> = S extends z.ZodType ? z.infer<S> : Fallback;
type InputOr<S, Fallback> = S extends z.ZodType ? z.input<S> : Fallback;

export type EndpointParams<E extends EndpointDefinition> = InferOr<E["params"], undefined>;
export type EndpointQuery<E extends EndpointDefinition> = InferOr<E["query"], undefined>;
/** サーバー側で検証済みのリクエストボディ（デフォルト値が埋まった後） */
export type EndpointBody<E extends EndpointDefinition> = InferOr<E["body"], undefined>;
/** クライアントが送るリクエストボディ（省略可能な項目は省略できる） */
export type EndpointBodyInput<E extends EndpointDefinition> = InputOr<E["body"], undefined>;
export type EndpointQueryInput<E extends EndpointDefinition> = InputOr<E["query"], undefined>;
export type EndpointResponse<E extends EndpointDefinition> = z.infer<E["response"]["schema"]>;
