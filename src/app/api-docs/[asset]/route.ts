import { readFile } from "node:fs/promises";
import path from "node:path";
import { buildOpenApiDocument } from "@/contracts/openapi";

/** Swagger UIの静的ファイル（swagger-ui-dist）と、契約から生成したOpenAPIを返す */
const ASSETS: ReadonlyMap<string, string> = new Map([
  ["swagger-ui.css", "text/css; charset=utf-8"],
  ["swagger-ui-bundle.js", "text/javascript; charset=utf-8"],
]);

export async function GET(_request: Request, context: { params: Promise<{ asset: string }> }): Promise<Response> {
  const { asset } = await context.params;

  if (asset === "openapi.json") {
    return Response.json(buildOpenApiDocument());
  }

  // 許可したファイル名だけを返す（Map なので "constructor" などのプロトタイプのキーには反応しない）
  const contentType = ASSETS.get(asset);
  if (!contentType) return new Response("Not Found", { status: 404 });

  const body = await readFile(path.join(process.cwd(), "node_modules", "swagger-ui-dist", asset));
  return new Response(body, {
    headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=86400" },
  });
}
