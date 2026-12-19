/**
 * Route Handler を契約（src/contracts/endpoints.ts）どおりに作るためのヘルパー。
 * src/app/api 以下の route.ts は必ず route() か streamRoute() で作る（npm test が検査する）。
 *
 *   export const POST = route(endpoints.createPersona, async ({ body }) => { ... return persona; });
 *
 * - 入力（パス・クエリ・ボディ）を契約のスキーマで検証し、違反は 400 VALIDATION_ERROR
 * - 出力も契約のスキーマで検証し、違反は 500 INTERNAL_ERROR（契約とずれた応答を外に出さない）
 * - 契約の errors に無いエラーコードを投げた場合も 500 INTERNAL_ERROR
 */
import "server-only";
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { z } from "zod";
import {
  CONSENT_HEADER,
  errorCodesOf,
  missingBeforeSuccess,
  streamErrorCodesOf,
  type EndpointBody,
  type EndpointDefinition,
  type EndpointParams,
  type EndpointQuery,
  type EndpointResponse,
} from "@/contracts/endpoint";
import type { ErrorCode } from "@/contracts/errors";
import { consentVersion } from "@/lib/consent";
import { aiProvider } from "@/server/ai/config";
import { ApiError, toApiError } from "./api-error";

type JsonEndpoint = EndpointDefinition & { response: { kind: "json" } };
type SseEndpoint = EndpointDefinition & { response: { kind: "sse" } };

export type RouteInput<E extends EndpointDefinition> = {
  params: EndpointParams<E>;
  query: EndpointQuery<E>;
  body: EndpointBody<E>;
  request: Request;
};

type RouteContext = { params: Promise<Record<string, string | string[] | undefined>> };

/** メディアタイプ（; より前を trim して小文字にしたもの）が application/json か。charset などの付加は問わない */
function isJsonContentType(contentType: string | null): boolean {
  return contentType !== null && contentType.split(";")[0].trim().toLowerCase() === "application/json";
}

async function parseInput<E extends EndpointDefinition>(
  endpoint: E,
  request: Request,
  context: RouteContext | undefined,
): Promise<RouteInput<E>> {
  const issues: Record<string, unknown> = {};

  let params: unknown = undefined;
  if (endpoint.params) {
    const result = endpoint.params.safeParse((await context?.params) ?? {});
    if (result.success) params = result.data;
    else issues.params = z.treeifyError(result.error);
  }

  let query: unknown = undefined;
  if (endpoint.query) {
    const raw = Object.fromEntries(new URL(request.url).searchParams);
    const result = endpoint.query.safeParse(raw);
    if (result.success) query = result.data;
    else issues.query = z.treeifyError(result.error);
  }

  let body: unknown = undefined;
  if (endpoint.body) {
    // JSON の本文は Content-Type: application/json のときだけ読む。text/plain などを受け付けると、
    // 別サイトのフォーム（<form enctype="text/plain">）から本文を細工したPOSTが届き、Cookieの発行などが起きてしまう。
    // ハンドラーより前に拒むので、プレイヤーの作成も Cookie の発行も起きない
    if (!isJsonContentType(request.headers.get("Content-Type"))) {
      throw new ApiError("VALIDATION_ERROR", "リクエストボディはJSON（Content-Type: application/json）で送ってください。");
    }
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      throw new ApiError("VALIDATION_ERROR", "リクエストボディがJSONではありません。");
    }
    const result = endpoint.body.safeParse(raw);
    if (result.success) body = result.data;
    else issues.body = z.treeifyError(result.error);
  }

  if (Object.keys(issues).length > 0) {
    throw new ApiError("VALIDATION_ERROR", "リクエストの内容が正しくありません。", issues);
  }
  return { params, query, body, request } as RouteInput<E>;
}

/**
 * 同意が要るAPI（契約の consent: "required"）なら、本人が同意した送り先の版（CONSENT_HEADER）が今の送り先の版と同じかを確かめる。
 * 違えば（無ければ）ハンドラーを呼ばない（AIに送らない・何も保存しない）。同意のダイアログを出している間に送り先が変わった場合などを防ぐ
 */
function checkConsent(endpoint: EndpointDefinition, request: Request): void {
  if (endpoint.consent !== "required") return;
  if (request.headers.get(CONSENT_HEADER) === consentVersion(aiProvider())) return;
  throw new ApiError("CONSENT_REQUIRED", "AIの送り先への同意を確かめられませんでした。今の送り先の説明を読んで、同意し直してください。");
}

/**
 * 契約に書かれていないエラーコードは INTERNAL_ERROR に置き換える。
 * allowed を渡すと、その一覧で判定する（ストリームの途中では、開始前にだけ返すコードを除いた一覧を使う）
 */
function enforceDeclaredError(endpoint: EndpointDefinition, error: unknown, allowed: readonly ErrorCode[] = errorCodesOf(endpoint)): ApiError {
  const apiError = toApiError(error);
  if (allowed.includes(apiError.code)) return apiError;
  console.error(`契約違反: ${endpoint.id} は ${apiError.code} を返せません（endpoints.ts の errors に追加するか、別のコードにする）`);
  return new ApiError("INTERNAL_ERROR", "サーバーでエラーが発生しました。", { undeclaredCode: apiError.code });
}

function errorResponse(error: ApiError): Response {
  return Response.json({ error: error.toBody() }, { status: error.status });
}

/** JSONを返すエンドポイント */
export function route<E extends JsonEndpoint>(
  endpoint: E,
  handler: (input: RouteInput<E>) => Promise<z.input<E["response"]["schema"]>>,
) {
  return async (request: Request, context?: RouteContext): Promise<Response> => {
    // APIの応答は常にリクエスト時に作る（ビルド時に事前生成しない）
    await connection();
    try {
      const input = await parseInput(endpoint, request, context);
      checkConsent(endpoint, request);
      const result = await handler(input);
      const parsed = endpoint.response.schema.safeParse(result);
      if (!parsed.success) {
        console.error(`契約違反: ${endpoint.id} の応答がスキーマに合いません`, z.treeifyError(parsed.error));
        throw new ApiError("INTERNAL_ERROR", "サーバーの応答が契約に違反しました。", z.treeifyError(parsed.error));
      }
      return Response.json(parsed.data, { status: endpoint.response.status });
    } catch (error) {
      // Next.jsの内部制御（cookies()やconnection()など）の例外はNext.jsに返す
      unstable_rethrow(error);
      return errorResponse(enforceDeclaredError(endpoint, error));
    }
  };
}

/**
 * Server-Sent Events を返すエンドポイント。
 * handler は検証・存在確認を済ませてから、イベントを順に返す AsyncIterable を返す。
 * - AsyncIterable を返す前に投げたエラー → JSONのエラーレスポンス
 * - ストリーム開始後のエラー → `error` イベントを送って終了
 * - 終端イベント（契約の terminalEventTypes）を送ったら、そこで終了する
 * - 終端イベントを送らずに終わったら、契約違反として `error` イベントで終了する
 * クライアントの切断は request.signal で分かる。ハンドラーはAI呼び出しなどにこれを渡すこと。
 */
/**
 * ストリームの生成側を止める（後始末）。失敗しても、送り済みの終端には影響させない
 * （閉じたストリームに error を足そうとすると、まだ読まれていない終端が捨てられるため）。
 * return() がその場で例外を投げる場合も、Promise が拒否される場合も、ここで受け止める。
 * ログには例外オブジェクトを渡さない（原因に、上流の説明＝入力や生成文が入りうるため。設計書 8.1）
 */
async function closeIterator(endpoint: EndpointDefinition, iterator: AsyncIterator<unknown>): Promise<void> {
  try {
    await iterator.return?.();
  } catch {
    console.error(`${endpoint.id} のストリームの後始末に失敗しました`);
  }
}

export function streamRoute<E extends SseEndpoint>(
  endpoint: E,
  handler: (input: RouteInput<E>) => Promise<AsyncIterable<EndpointResponse<E>>>,
) {
  return async (request: Request, context?: RouteContext): Promise<Response> => {
    await connection();
    let events: AsyncIterable<EndpointResponse<E>>;
    try {
      const input = await parseInput(endpoint, request, context);
      checkConsent(endpoint, request);
      events = await handler(input);
    } catch (error) {
      unstable_rethrow(error);
      return errorResponse(enforceDeclaredError(endpoint, error));
    }

    const encoder = new TextEncoder();
    const terminal = new Set<string>(endpoint.response.terminalEventTypes);
    const streamCodes = streamErrorCodesOf(endpoint);
    const seen: string[] = [];
    const iterator = events[Symbol.asyncIterator]();
    const send = (controller: ReadableStreamDefaultController<Uint8Array>, event: unknown) =>
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));

    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { value, done } = await iterator.next();
          if (done) {
            // 契約上、ストリームは必ず終端イベントで終わる。ハンドラーが終端を送らずに終わったら error で閉じる
            console.error(`契約違反: ${endpoint.id} のストリームが終端イベント（${[...terminal].join("/")}）なしで終わりました`);
            throw new ApiError("INTERNAL_ERROR", "サーバーの処理が途中で終わりました。");
          }
          const parsed = endpoint.response.schema.safeParse(value);
          if (!parsed.success) {
            console.error(`契約違反: ${endpoint.id} のイベントがスキーマに合いません`, z.treeifyError(parsed.error));
            throw new ApiError("INTERNAL_ERROR", "サーバーの応答が契約に違反しました。");
          }
          const event = parsed.data as { type: string; error?: { code: ErrorCode } };
          if (event.type === "error" && event.error && !streamCodes.includes(event.error.code)) {
            throw new ApiError(event.error.code, "契約に無いエラーコード");
          }
          const missing = missingBeforeSuccess(endpoint, seen, event.type);
          if (missing.length > 0) {
            console.error(`契約違反: ${endpoint.id} のストリームが ${missing.join("/")} を送らずに ${event.type} で終わろうとしました`);
            throw new ApiError("INTERNAL_ERROR", "サーバーの処理が途中で終わりました。");
          }
          seen.push(event.type);
          send(controller, event);
          if (terminal.has(event.type)) {
            controller.close();
            await closeIterator(endpoint, iterator);
          }
        } catch (error) {
          const apiError = enforceDeclaredError(endpoint, error, streamCodes);
          send(controller, { type: "error", error: apiError.toBody() });
          controller.close();
          await closeIterator(endpoint, iterator);
        }
      },
      async cancel() {
        // クライアントが切断したら、生成側（AI呼び出しなど）も止める
        await closeIterator(endpoint, iterator);
      },
    });

    return new Response(stream, {
      status: endpoint.response.status,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        // リバースプロキシでのバッファリングを止める（Nginx向け。Caddyはそのまま流れる）
        "X-Accel-Buffering": "no",
      },
    });
  };
}
