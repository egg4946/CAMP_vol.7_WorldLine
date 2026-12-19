/**
 * endpoints.ts から OpenAPI 3.1 ドキュメントを組み立てる。
 * 出力先の docs/openapi.json は生成物なので手で編集しない（npm run openapi）。
 */
import { z } from "zod";
import {
  createDocument,
  type ZodOpenApiOperationObject,
  type ZodOpenApiPathsObject,
  type ZodOpenApiResponsesObject,
} from "zod-openapi";
import { CONSENT_HEADER, errorCodesOf, type EndpointDefinition } from "./endpoint";
import { endpoints } from "./endpoints";
import { ApiErrorBody, ERROR_STATUS, ErrorCode } from "./errors";

export const API_VERSION = "0.2.0";
export const PLAYER_COOKIE = "wl_player";
const SECURITY_SCHEME = "playerCookie";

/** HTTPステータスごとに、そのエンドポイントが返しうるエラーコードをまとめる */
export function errorCodesByStatus(e: EndpointDefinition): Map<number, ErrorCode[]> {
  const byStatus = new Map<number, ErrorCode[]>();
  for (const code of errorCodesOf(e)) {
    const status = ERROR_STATUS[code];
    byStatus.set(status, [...(byStatus.get(status) ?? []), code]);
  }
  return new Map([...byStatus.entries()].sort(([a], [b]) => a - b));
}

/** そのステータスで返しうるコードだけに絞ったエラー応答のスキーマ */
function errorResponseSchema(codes: ErrorCode[]) {
  return z.object({
    error: ApiErrorBody.extend({ code: ErrorCode.extract(codes as [ErrorCode, ...ErrorCode[]]) }),
  });
}

function security(e: EndpointDefinition): ZodOpenApiOperationObject["security"] {
  if (e.player === "required") return [{ [SECURITY_SCHEME]: [] }];
  if (e.player === "issue") return [{}, { [SECURITY_SCHEME]: [] }];
  return [];
}

function successResponse(e: EndpointDefinition): ZodOpenApiResponsesObject {
  const r = e.response;
  const headers =
    e.player === "issue"
      ? {
          "Set-Cookie": {
            description: `プレイヤー識別Cookie（${PLAYER_COOKIE}、HttpOnly）。まだ持っていない場合だけ発行する`,
            schema: { type: "string" as const },
          },
        }
      : undefined;

  if (r.kind === "sse") {
    const schemaId = (r.schema.meta() as { id?: string } | undefined)?.id;
    return {
      [String(r.status)]: {
        description: r.description,
        content: {
          "text/event-stream": {
            // 本文全体は1つのJSONではない。各 data: 行のJSONの形は x-sse-data-schema を見る
            schema: {
              type: "string" as const,
              description: [
                "Server-Sent Events。本文は `data: <JSON>` と空行の繰り返し（本文全体は1つのJSONではない）。",
                `各 data: 行のJSONは ${schemaId ?? "イベント"} の形。終端イベント: ${r.terminalEventTypes.join(" / ")}`,
              ].join("\n"),
              ...(schemaId ? { "x-sse-data-schema": { $ref: `#/components/schemas/${schemaId}` } } : {}),
              "x-sse-terminal-event-types": [...r.terminalEventTypes],
            },
          },
        },
        ...(headers ? { headers } : {}),
      },
    };
  }

  return {
    [String(r.status)]: {
      description: r.description,
      content: { "application/json": { schema: r.schema } },
      ...(headers ? { headers } : {}),
    },
  };
}

function toOperation(e: EndpointDefinition): ZodOpenApiOperationObject {
  const requestParams: ZodOpenApiOperationObject["requestParams"] = {};
  if (e.params) requestParams.path = e.params;
  if (e.query) requestParams.query = e.query;
  if (e.consent === "required") {
    requestParams.header = z.object({
      [CONSENT_HEADER]: z.string().meta({ description: "本人が同意したAIの送り先の版（例：consent-v2:openai）。今の送り先と違えば CONSENT_REQUIRED" }),
    });
  }

  const planned = e.availability === "planned";
  const description = [
    planned ? "**【未実装】契約だけ決まっている。まだ呼び出せない（404になる）。**" : null,
    e.description ?? null,
  ]
    .filter(Boolean)
    .join("\n\n");

  const errors = Object.fromEntries(
    [...errorCodesByStatus(e).entries()].map(([status, codes]) => [
      String(status),
      { description: codes.join(" / "), content: { "application/json": { schema: errorResponseSchema(codes) } } },
    ]),
  );

  return {
    operationId: e.id,
    tags: [e.tag],
    summary: planned ? `【未実装】${e.summary}` : e.summary,
    ...(description ? { description } : {}),
    security: security(e),
    "x-availability": e.availability,
    ...(Object.keys(requestParams).length > 0 ? { requestParams } : {}),
    ...(e.body ? { requestBody: { required: true, content: { "application/json": { schema: e.body } } } } : {}),
    responses: { ...successResponse(e), ...errors },
  };
}

export function buildOpenApiDocument() {
  const all = Object.values(endpoints as Record<string, EndpointDefinition>);
  const paths: ZodOpenApiPathsObject = {};
  // パスとメソッドの順序を固定し、生成結果を毎回同じにする
  const sorted = [...all].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
  for (const e of sorted) {
    paths[e.path] ??= {};
    paths[e.path][e.method] = toOperation(e);
  }

  // SSEのイベントの形は本文のスキーマから参照されないので、components に明示的に登録する
  const sseSchemas = Object.fromEntries(
    all
      .filter((e) => e.response.kind === "sse")
      .map((e) => [(e.response.schema.meta() as { id: string }).id, e.response.schema]),
  );

  return createDocument({
    openapi: "3.1.0",
    info: {
      title: "WorldLine API",
      version: API_VERSION,
      description: [
        "WorldLineのAPI契約。src/contracts/endpoints.ts から自動生成している（手で編集しない）。",
        "",
        "- summary が【未実装】の操作は、契約だけ決まっていてまだ呼び出せない（x-availability: planned）",
        `- プレイヤーはCookie（${PLAYER_COOKIE}）で識別する。最初の POST /api/personas で発行される。他のプレイヤーのリソースは NOT_FOUND`,
        "- 文字列の入力は、前後の空白を取り除いてから長さを検証する",
        "- エラー応答の code は、ステータスごとに記載したものだけが返る",
      ].join("\n"),
    },
    tags: [
      { name: "System", description: "動作確認" },
      { name: "Persona", description: "現実のユーザー（主人公の元になる人物像）" },
      { name: "World", description: "世界線の作成と一覧" },
      { name: "Turn", description: "ターンの取得と進行" },
    ],
    components: {
      schemas: sseSchemas,
      securitySchemes: {
        [SECURITY_SCHEME]: {
          type: "apiKey",
          in: "cookie",
          name: PLAYER_COOKIE,
          description: "POST /api/personas で発行される匿名のプレイヤー識別Cookie（HttpOnly）",
        },
      },
    },
    paths,
  });
}

export function serializeOpenApiDocument(): string {
  return `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`;
}
