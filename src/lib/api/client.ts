/**
 * 画面からAPIを呼ぶためのクライアント。URLや型を手で書かず、必ず契約（endpoints）を渡して使う。
 *
 *   const persona = await callApi(endpoints.createPersona, { body: { occupation: "大学生", ... } });
 *   for await (const event of streamApi(endpoints.advanceWorldNode, { params, body })) { ... }
 *
 * 契約どおりでない応答は、すべて ApiClientError として失敗させる（画面が誤った状態にならないように）。
 * - リクエスト：送る前に契約で検証する（送るのは入力そのもの。正規化はサーバーが1回だけ行う）
 * - 成功：ステータスとContent-Typeが契約どおりで、本文が契約のスキーマに合うこと
 * - エラー：そのエンドポイントが返しうるコードで、ステータスがコードと一致すること
 * - ストリーム：各イベントが契約に合い、終端イベント（done / error など）で終わること
 */
import type { z } from "zod";
import { CONSENT_HEADER, errorCodesOf, missingBeforeSuccess, streamErrorCodesOf, type EndpointDefinition, type EndpointResponse } from "@/contracts/endpoint";
import { ERROR_STATUS, ErrorResponse, type ErrorCode } from "@/contracts/errors";
import { localStore } from "@/lib/browser-storage";
import { recordedConsent } from "@/lib/consent";

type JsonEndpoint = EndpointDefinition & { response: { kind: "json" } };
type SseEndpoint = EndpointDefinition & { response: { kind: "sse" } };

type InputPart<S, Key extends string> = S extends z.ZodType
  ? { [K in Key]: z.input<S> }
  : { [K in Key]?: undefined };

export type CallOptions<E extends EndpointDefinition> = InputPart<E["params"], "params"> &
  InputPart<E["query"], "query"> &
  InputPart<E["body"], "body"> & {
    signal?: AbortSignal;
    /** サーバー側やテストから呼ぶときだけ指定する（ブラウザでは不要） */
    baseUrl?: string;
    /** 同意が要るAPIで送る同意の版。省略するとブラウザに記録した同意を送る（テストから指定する） */
    consent?: string;
  };

/**
 * code：
 * - ErrorCode … サーバーが契約どおりに返したエラー
 * - INVALID_REQUEST … 送ろうとした入力が契約に合わない（送信していない）
 * - INVALID_RESPONSE … 応答が契約に合わない（ステータス・コード・本文の形・ストリームの形式）
 * - NETWORK_ERROR … 接続できない、または途中で通信エラー
 * - STREAM_INTERRUPTED … ストリームが終端イベントの前に終わった
 */
export type ApiClientErrorCode = ErrorCode | "INVALID_REQUEST" | "INVALID_RESPONSE" | "NETWORK_ERROR" | "STREAM_INTERRUPTED";

export class ApiClientError extends Error {
  constructor(
    readonly code: ApiClientErrorCode,
    message: string,
    readonly status: number | null,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export function buildPath(path: string, params: Record<string, unknown> | undefined): string {
  return path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = params?.[name];
    if (value === undefined || value === null || value === "") {
      throw new Error(`パスパラメータ ${name} が指定されていません（${path}）`);
    }
    return encodeURIComponent(String(value));
  });
}

function validateInput(schema: z.ZodType | undefined, value: unknown, part: string, endpoint: EndpointDefinition): void {
  if (!schema) return;
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ApiClientError("INVALID_REQUEST", `${endpoint.id} の${part}が契約に合いません`, null, result.error.issues);
  }
}

function buildRequest(endpoint: EndpointDefinition, options: CallOptions<EndpointDefinition>): [string, RequestInit] {
  validateInput(endpoint.params, options.params, "パスパラメータ", endpoint);
  validateInput(endpoint.query, options.query, "クエリ", endpoint);
  validateInput(endpoint.body, options.body, "ボディ", endpoint);

  let url = (options.baseUrl ?? "") + buildPath(endpoint.path, options.params as Record<string, unknown>);
  if (endpoint.query && options.query) {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query as Record<string, unknown>)) {
      if (value === undefined || value === null) continue;
      // クエリは単一の値だけ（配列・オブジェクトは契約で禁止している。contracts.test.ts 参照）
      search.set(key, String(value));
    }
    const qs = search.toString();
    if (qs) url += `?${qs}`;
  }

  const init: RequestInit = {
    method: endpoint.method.toUpperCase(),
    signal: options.signal,
    credentials: "same-origin",
    headers: { Accept: endpoint.response.kind === "sse" ? "text/event-stream" : "application/json" },
  };
  if (endpoint.body) {
    init.body = JSON.stringify(options.body);
    init.headers = { ...init.headers, "Content-Type": "application/json" };
  }
  if (endpoint.consent === "required") {
    // 本人が同意した送り先の版。サーバーが今の送り先と照らし合わせ、違えば何もせずに CONSENT_REQUIRED を返す
    const consent = options.consent ?? recordedConsent(localStore());
    if (consent !== null) init.headers = { ...init.headers, [CONSENT_HEADER]: consent };
  }
  return [url, init];
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new ApiClientError("NETWORK_ERROR", "サーバーに接続できませんでした。", null, error);
  }
}

/** Content-Type のメディアタイプ（charset などの付加は除き、小文字にしたもの） */
function mediaTypeOf(response: Response): string {
  return (response.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
}

/** 本文を読まずに捨てる（ヘッダーだけで契約違反と分かったとき、本文の終わりを待たない） */
function discardBody(response: Response): void {
  response.body?.cancel().catch(() => {});
}

const NOT_JSON = Symbol("not json");

/**
 * JSONの本文を読む。中断（AbortError）はそのまま投げ、読み取り中の通信障害は NETWORK_ERROR にする。
 * JSONとして読めなければ NOT_JSON を返す（契約違反かどうかは呼び出し側が決める）
 */
async function readJson(response: Response): Promise<unknown> {
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new ApiClientError("NETWORK_ERROR", "通信が途中で切れました。", response.status, error);
  }
  try {
    return JSON.parse(text);
  } catch {
    return NOT_JSON;
  }
}

/** エラー応答を、そのエンドポイントの契約で検証して ApiClientError にする */
async function toResponseError(endpoint: EndpointDefinition, response: Response): Promise<ApiClientError> {
  // エラー応答も、契約どおり application/json で、契約にあるステータスのときだけ本文を読む（それ以外は本文を待たない）
  const declaredStatuses = new Set<number>(errorCodesOf(endpoint).map((code) => ERROR_STATUS[code]));
  if (mediaTypeOf(response) !== "application/json" || !declaredStatuses.has(response.status)) {
    discardBody(response);
    return new ApiClientError("INVALID_RESPONSE", `${endpoint.id} が契約に無いエラー応答を返しました（HTTP ${response.status}）`, response.status);
  }
  const body = await readJson(response);
  const parsed = ErrorResponse.safeParse(body);
  if (parsed.success) {
    const { code, message, details } = parsed.data.error;
    if (errorCodesOf(endpoint).includes(code) && ERROR_STATUS[code] === response.status) {
      return new ApiClientError(code, message, response.status, details);
    }
  }
  return new ApiClientError(
    "INVALID_RESPONSE",
    `${endpoint.id} が契約に無いエラー応答を返しました（HTTP ${response.status}）`,
    response.status,
    body === NOT_JSON ? undefined : body,
  );
}

function expectSuccess(endpoint: EndpointDefinition, response: Response, mediaType: string): void {
  const contentType = response.headers.get("Content-Type") ?? "";
  if (response.status !== endpoint.response.status || mediaTypeOf(response) !== mediaType) {
    discardBody(response);
    throw new ApiClientError(
      "INVALID_RESPONSE",
      `${endpoint.id} の応答が契約と違います（HTTP ${response.status}、${contentType || "Content-Typeなし"}）`,
      response.status,
    );
  }
}

export async function callApi<E extends JsonEndpoint>(
  endpoint: E,
  // 必須の入力（params/query/body）が無いエンドポイントだけ、options を省略できる
  ...[options]: Partial<CallOptions<E>> extends CallOptions<E> ? [CallOptions<E>?] : [CallOptions<E>]
): Promise<EndpointResponse<E>> {
  const [url, init] = buildRequest(endpoint, (options ?? {}) as CallOptions<EndpointDefinition>);
  const response = await send(url, init);
  if (!response.ok) throw await toResponseError(endpoint, response);
  expectSuccess(endpoint, response, "application/json");

  const json = await readJson(response);
  if (json === NOT_JSON) {
    throw new ApiClientError("INVALID_RESPONSE", `${endpoint.id} の応答がJSONではありません`, response.status);
  }
  const parsed = endpoint.response.schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiClientError("INVALID_RESPONSE", `${endpoint.id} の応答が契約に合いません`, response.status, parsed.error.issues);
  }
  return parsed.data as EndpointResponse<E>;
}

/**
 * SSEの本文を「data の中身（1イベント分の文字列）」に分解する。
 * 改行は \n / \r\n / \r のどれでもよく、チャンクの境界がどこで切れていても正しく読める。
 */
export async function* parseSseData(chunks: AsyncIterable<string>): AsyncGenerator<string, void, undefined> {
  let buffer = "";
  let data: string[] = [];

  function* takeLines(final: boolean): Generator<string> {
    while (true) {
      const i = buffer.search(/[\r\n]/);
      if (i === -1) return;
      // 末尾の \r は次のチャンクの \n と組かもしれないので、最後のチャンクでなければ待つ
      if (buffer[i] === "\r" && i === buffer.length - 1 && !final) return;
      const line = buffer.slice(0, i);
      buffer = buffer.slice(buffer[i] === "\r" && buffer[i + 1] === "\n" ? i + 2 : i + 1);
      yield line;
    }
  }

  function* handle(line: string): Generator<string> {
    if (line === "") {
      if (data.length > 0) yield data.join("\n");
      data = [];
    } else if (line.startsWith("data:")) {
      data.push(line.slice(line.startsWith("data: ") ? 6 : 5));
    }
    // コメント（":"）や event / id / retry 行は使わない
  }

  for await (const chunk of chunks) {
    buffer += chunk;
    for (const line of takeLines(false)) yield* handle(line);
  }
  for (const line of takeLines(true)) yield* handle(line);
  // 空行で終わっていないイベントは不完全なので捨てる（SSEの仕様どおり）
}

/** Server-Sent Events を1件ずつ検証して返す。終端イベントを返したら終わる */
export async function* streamApi<E extends SseEndpoint>(
  endpoint: E,
  options: CallOptions<E>,
): AsyncGenerator<EndpointResponse<E>> {
  const [url, init] = buildRequest(endpoint, options as CallOptions<EndpointDefinition>);
  const response = await send(url, init);
  if (!response.ok) throw await toResponseError(endpoint, response);
  expectSuccess(endpoint, response, "text/event-stream");
  if (!response.body) throw new ApiClientError("INVALID_RESPONSE", "ストリームが空です", response.status);

  const terminal = new Set<string>(endpoint.response.terminalEventTypes);
  const seen: string[] = [];
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  async function* chunks(): AsyncGenerator<string> {
    while (true) {
      let result: ReadableStreamReadResult<string>;
      try {
        result = await reader.read();
      } catch (error) {
        if (isAbort(error)) throw error;
        // 終端イベントの前に切れたものとして扱う（docs/api.md：done / error の前に切れたら STREAM_INTERRUPTED）
        throw new ApiClientError("STREAM_INTERRUPTED", "通信が途中で切れました。もう一度お試しください。", response.status, error);
      }
      if (result.done) return;
      yield result.value;
    }
  }

  try {
    for await (const data of parseSseData(chunks())) {
      let json: unknown;
      try {
        json = JSON.parse(data);
      } catch {
        throw new ApiClientError("INVALID_RESPONSE", `${endpoint.id} のイベントがJSONではありません`, response.status, data);
      }
      const parsed = endpoint.response.schema.safeParse(json);
      if (!parsed.success) {
        throw new ApiClientError("INVALID_RESPONSE", `${endpoint.id} のイベントが契約に合いません`, response.status, parsed.error.issues);
      }
      const event = parsed.data as { type?: string; error?: { code?: ErrorCode } };
      // error イベントのコードも、そのエンドポイントの契約で確かめる（JSONのエラー応答と同じ扱い）
      // ストリームを始める前にだけ返すコード（REQUEST_IN_PROGRESS など）は、error イベントでは契約違反
      if (event.type === "error" && event.error?.code && !streamErrorCodesOf(endpoint).includes(event.error.code)) {
        throw new ApiClientError("INVALID_RESPONSE", `${endpoint.id} が契約に無いエラーコードを返しました（${event.error.code}）`, response.status, json);
      }
      // 通常のターンで、成功の終端の前に必須のイベント（action_resolved など）が無ければ契約違反
      const missing = missingBeforeSuccess(endpoint, seen, event.type ?? "");
      if (missing.length > 0) {
        throw new ApiClientError("INVALID_RESPONSE", `${endpoint.id} が ${missing.join("/")} を送らずに終わりました`, response.status, json);
      }
      seen.push(event.type ?? "");
      yield parsed.data as EndpointResponse<E>;
      if (terminal.has(event.type ?? "")) return;
    }
    throw new ApiClientError("STREAM_INTERRUPTED", "通信が途中で切れました。もう一度お試しください。", response.status);
  } finally {
    await reader.cancel().catch(() => {});
  }
}
