/**
 * 画面からAPIを呼ぶためのクライアント。URLや型を手で書かず、必ず契約（endpoints）を渡して使う。
 *
 *   const persona = await callApi(endpoints.createPersona, { body: { occupation: "大学生", ... } });
 *   for await (const event of streamApi(endpoints.advanceWorldNode, { params, body })) { ... }
 *
 * - リクエストボディは送信前に契約で検証する
 * - レスポンスも契約で検証する（サーバーとずれていたらすぐ気づける）
 * - エラーは ApiClientError（code で分岐できる）
 */
import type { z } from "zod";
import type { EndpointDefinition, EndpointResponse } from "@/contracts/endpoint";
import { ErrorResponse, type ErrorCode } from "@/contracts/errors";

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
  };

export class ApiClientError extends Error {
  constructor(
    readonly code: ErrorCode | "NETWORK_ERROR" | "INVALID_RESPONSE",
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

function buildRequest(endpoint: EndpointDefinition, options: CallOptions<EndpointDefinition>): [string, RequestInit] {
  const params = endpoint.params ? endpoint.params.parse(options.params) : undefined;
  let url = (options.baseUrl ?? "") + buildPath(endpoint.path, params as Record<string, unknown>);

  if (endpoint.query) {
    const query = endpoint.query.parse(options.query) as Record<string, unknown>;
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) search.set(key, String(value));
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
    init.body = JSON.stringify(endpoint.body.parse(options.body));
    init.headers = { ...init.headers, "Content-Type": "application/json" };
  }
  return [url, init];
}

async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiClientError("NETWORK_ERROR", "サーバーに接続できませんでした。", null, error);
  }
}

async function throwIfError(response: Response): Promise<void> {
  if (response.ok) return;
  const body = await response.json().catch(() => null);
  const parsed = ErrorResponse.safeParse(body);
  if (parsed.success) {
    const { code, message, details } = parsed.data.error;
    throw new ApiClientError(code, message, response.status, details);
  }
  throw new ApiClientError("INVALID_RESPONSE", `想定外のエラー応答です（HTTP ${response.status}）`, response.status, body);
}

export async function callApi<E extends JsonEndpoint>(
  endpoint: E,
  // 必須の入力（params/query/body）が無いエンドポイントだけ、options を省略できる
  ...[options]: Partial<CallOptions<E>> extends CallOptions<E> ? [CallOptions<E>?] : [CallOptions<E>]
): Promise<EndpointResponse<E>> {
  const [url, init] = buildRequest(endpoint, (options ?? {}) as CallOptions<EndpointDefinition>);
  const response = await send(url, init);
  await throwIfError(response);

  const json = await response.json().catch(() => undefined);
  const parsed = endpoint.response.schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiClientError("INVALID_RESPONSE", `${endpoint.id} の応答が契約に合いません`, response.status, parsed.error.issues);
  }
  return parsed.data as EndpointResponse<E>;
}

/** Server-Sent Events を1件ずつ検証して返す */
export async function* streamApi<E extends SseEndpoint>(
  endpoint: E,
  options: CallOptions<E>,
): AsyncGenerator<EndpointResponse<E>> {
  const [url, init] = buildRequest(endpoint, options as CallOptions<EndpointDefinition>);
  const response = await send(url, init);
  await throwIfError(response);
  if (!response.body) throw new ApiClientError("INVALID_RESPONSE", "ストリームが空です", response.status);

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value.replace(/\r\n/g, "\n");
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        const parsed = endpoint.response.schema.safeParse(JSON.parse(data));
        if (!parsed.success) {
          throw new ApiClientError("INVALID_RESPONSE", `${endpoint.id} のイベントが契約に合いません`, response.status, parsed.error.issues);
        }
        yield parsed.data as EndpointResponse<E>;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
