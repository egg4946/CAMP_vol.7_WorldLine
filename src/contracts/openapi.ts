/**
 * endpoints.ts から OpenAPI 3.1 ドキュメントを組み立てる。
 * 出力先の docs/openapi.json は生成物なので手で編集しない（npm run openapi）。
 */
import { createDocument, type ZodOpenApiOperationObject, type ZodOpenApiPathsObject } from "zod-openapi";
import { errorCodesOf, type EndpointDefinition } from "./endpoint";
import { endpoints } from "./endpoints";
import { ERROR_STATUS, ErrorResponse, type ErrorCode } from "./errors";

export const API_VERSION = "0.1.0";

function errorResponses(codes: readonly ErrorCode[]) {
  const byStatus = new Map<number, ErrorCode[]>();
  for (const code of codes) {
    const status = ERROR_STATUS[code];
    const list = byStatus.get(status) ?? [];
    if (!list.includes(code)) list.push(code);
    byStatus.set(status, list);
  }
  return Object.fromEntries(
    [...byStatus.entries()]
      .sort(([a], [b]) => a - b)
      .map(([status, list]) => [
        String(status),
        {
          description: list.join(" / "),
          content: { "application/json": { schema: ErrorResponse } },
        },
      ]),
  );
}

function toOperation(e: EndpointDefinition): ZodOpenApiOperationObject {
  const requestParams: ZodOpenApiOperationObject["requestParams"] = {};
  if (e.params) requestParams.path = e.params;
  if (e.query) requestParams.query = e.query;

  const contentType = e.response.kind === "sse" ? "text/event-stream" : "application/json";

  return {
    operationId: e.id,
    tags: [e.tag],
    summary: e.summary,
    ...(e.description ? { description: e.description } : {}),
    ...(e.params || e.query ? { requestParams } : {}),
    ...(e.body
      ? { requestBody: { required: true, content: { "application/json": { schema: e.body } } } }
      : {}),
    responses: {
      [String(e.response.status)]: {
        description: e.response.description,
        content: { [contentType]: { schema: e.response.schema } },
      },
      ...errorResponses(errorCodesOf(e)),
    },
  };
}

export function buildOpenApiDocument() {
  const paths: ZodOpenApiPathsObject = {};
  // パスとメソッドの順序を固定し、生成結果を毎回同じにする
  const sorted = Object.values(endpoints as Record<string, EndpointDefinition>).sort(
    (a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method),
  );
  for (const e of sorted) {
    paths[e.path] ??= {};
    paths[e.path][e.method] = toOperation(e);
  }

  return createDocument({
    openapi: "3.1.0",
    info: {
      title: "WorldLine API",
      version: API_VERSION,
      description: [
        "WorldLineのAPI契約。src/contracts/endpoints.ts から自動生成している（手で編集しない）。",
        "プレイヤーはCookie（wl_player）で識別し、他のプレイヤーのリソースは NOT_FOUND になる。",
      ].join("\n"),
    },
    tags: [
      { name: "System", description: "動作確認" },
      { name: "Persona", description: "現実のユーザー（主人公の元になる人物像）" },
      { name: "World", description: "世界線の作成と一覧" },
      { name: "Turn", description: "ターンの取得と進行" },
    ],
    paths,
  });
}

export function serializeOpenApiDocument(): string {
  return `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`;
}
