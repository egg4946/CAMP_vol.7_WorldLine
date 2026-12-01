import { readFile } from "node:fs/promises";
import path from "node:path";
import { buildOpenApiDocument } from "@/contracts/openapi";

/** Swagger UIの静的ファイル（swagger-ui-dist）と、契約から生成したOpenAPIを返す */
const ASSETS: Record<string, string> = {
  "swagger-ui.css": "text/css; charset=utf-8",
  "swagger-ui-bundle.js": "text/javascript; charset=utf-8",
};

export async function GET(_request: Request, context: { params: Promise<{ asset: string }> }): Promise<Response> {
  const { asset } = await context.params;

  if (asset === "openapi.json") {
    return Response.json(buildOpenApiDocument());
  }

  const contentType = ASSETS[asset];
  if (!contentType) return new Response("Not Found", { status: 404 });

  const file = path.join(process.cwd(), "node_modules", "swagger-ui-dist", asset);
  const body = await readFile(file);
  return new Response(body, {
    headers: { "Content-Type": contentType, "Cache-Control": "public, max-age=86400" },
  });
}
