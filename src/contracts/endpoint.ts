/**
 * API契約の「型」を定義する。各エンドポイントはこの形で endpoints.ts に1つずつ登録する。
 * - サーバー（src/server/http/route.ts）は、入力と出力をこの定義で必ず検証する
 * - クライアント（src/lib/api/client.ts）は、URL・ステータス・エラーコード・応答をこの定義で検証する
 * - OpenAPI（docs/openapi.json）はこの定義から自動生成する（手で書かない）
 */
import type { z } from "zod";
import { COMMON_ERRORS, type ErrorCode } from "./errors";

export type HttpMethod = "get" | "post" | "patch" | "delete";

/**
 * 本人が同意したAIの送り先の版を送るヘッダー（consent: "required" のエンドポイントで必須）。
 * 値は同意の版（src/lib/consent.ts の consentVersion。例：consent-v2:openai）
 */
export const CONSENT_HEADER = "x-worldline-consent";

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
  /** 1件のイベントの形（type で判別できる discriminated union） */
  schema: z.ZodType;
  /**
   * ストリームを終える イベントの type。ストリームは必ずこのどれかで終わる。
   * サーバーは終端イベント無しで終わらせず、クライアントは終端イベント無しの切断を失敗として扱う。
   */
  terminalEventTypes: readonly [string, ...string[]];
  /**
   * ストリームを始める前（JSONのエラー応答）にだけ返すコード。ストリームの error イベントでは使わない
   * （例：REQUEST_IN_PROGRESS は 409 で返し、画面が再送処理に入れるようにする）
   */
  preStreamOnlyErrors?: readonly ErrorCode[];
  /**
   * 成功の終端（success）の前に、必ず届くイベントの type。終端だけのストリーム（保存済みの再送など）は例外として通す。
   * サーバーは違反したら終端を送らず INTERNAL_ERROR にし、クライアントは INVALID_RESPONSE にする
   */
  requiredBeforeSuccess?: { success: string; eventTypes: readonly string[] };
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
  /**
   * planned：契約だけ決まっていて、まだ実装されていない（route.ts があってはいけない）
   * available：実装済み（route.ts が無ければテストが落ちる）
   * 実装したPRで planned → available に変える。
   */
  availability: "planned" | "available";
  /**
   * プレイヤー識別Cookie（wl_player）の扱い
   * none：使わない / issue：無ければ発行する（Set-Cookie）/
   * required：必要。無い・不正なら「リソースを1つも持たないプレイヤー」として扱う（個別の取得・操作は NOT_FOUND、一覧は空）
   */
  player: "none" | "issue" | "required";
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  response: JsonResponse | SseResponse;
  /**
   * 成功以外に返しうるエラー。INTERNAL_ERROR は全エンドポイントに、
   * VALIDATION_ERROR は入力（params/query/body）があるエンドポイントに自動で追加される
   */
  errors: readonly ErrorCode[];
  /**
   * required：本人の入力か人物像を外部のAIに送る。リクエストに、本人が同意した送り先の版を CONSENT_HEADER で付ける。
   * サーバーは処理の前に今の送り先の版と照らし合わせ、違えば（無ければ）AIを呼ばずに CONSENT_REQUIRED を返す（自動で追加される。ストリームでは開始前だけ）
   */
  consent?: "required";
};

export function defineEndpoint<const E extends EndpointDefinition>(endpoint: E): E {
  return endpoint;
}

/** このエンドポイントが返しうるエラーコード（共通エラーを含む）。入力がある場合だけ VALIDATION_ERROR、同意が要る場合だけ CONSENT_REQUIRED を含む */
export function errorCodesOf(e: EndpointDefinition): ErrorCode[] {
  const hasInput = Boolean(e.params || e.query || e.body);
  const common = COMMON_ERRORS.filter((c) => c !== "VALIDATION_ERROR" || hasInput);
  const consent: ErrorCode[] = e.consent === "required" ? ["CONSENT_REQUIRED"] : [];
  return [...new Set<ErrorCode>([...common, ...consent, ...e.errors])];
}

/**
 * 成功の終端が届いた時点で、足りない必須イベントの type を返す（問題なければ空）。
 * seen はそれまでに届いたイベントの type。終端が最初のイベントなら（保存済みの再送など）何も求めない
 */
export function missingBeforeSuccess(e: EndpointDefinition, seen: readonly string[], terminalType: string): string[] {
  if (e.response.kind !== "sse" || !e.response.requiredBeforeSuccess) return [];
  const { success, eventTypes } = e.response.requiredBeforeSuccess;
  if (terminalType !== success || seen.length === 0) return [];
  return eventTypes.filter((t) => !seen.includes(t));
}

/** ストリームの error イベントで返しうるエラーコード（開始前にだけ返すコードを除く）。JSONのエンドポイントは errorCodesOf と同じ */
export function streamErrorCodesOf(e: EndpointDefinition): ErrorCode[] {
  // 同意の照合は処理の前（ストリームを始める前）にだけ行う
  const preStreamOnly: readonly ErrorCode[] = e.response.kind === "sse" ? [...(e.response.preStreamOnlyErrors ?? []), "CONSENT_REQUIRED"] : [];
  return errorCodesOf(e).filter((code) => !preStreamOnly.includes(code));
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
