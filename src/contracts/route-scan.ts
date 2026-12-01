/**
 * src/app/api 以下の route.ts を読み、契約（endpoints.ts）との対応を調べる。
 * テスト（contracts.test.ts）と npm run contract:status から使う。Node.js専用。
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { EndpointDefinition } from "./endpoint";
import { endpoints } from "./endpoints";

export type RouteExport = {
  file: string;
  /** OpenAPI形式のパス（[id] → {id}） */
  path: string;
  method: string;
  helper: "route" | "streamRoute" | null;
  endpointId: string | null;
};

const HTTP_METHOD_EXPORT = /export\s+(?:const|let|var|async\s+function|function)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g;
const CONTRACT_EXPORT = /export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=\s*(route|streamRoute)\(\s*endpoints\.(\w+)\s*,/g;

export function scanRouteExports(projectRoot: string): RouteExport[] {
  const apiDir = path.join(projectRoot, "src", "app", "api");
  const files = (readdirSync(apiDir, { recursive: true }) as string[])
    .filter((f) => path.basename(f) === "route.ts")
    .map((f) => path.join(apiDir, f));

  const result: RouteExport[] = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const rel = path.relative(path.join(projectRoot, "src", "app"), path.dirname(file)).split(path.sep).join("/");
    const routePath = `/${rel}`.replace(/\[(\w+)\]/g, "{$1}");

    const wired = new Map<string, { helper: "route" | "streamRoute"; endpointId: string }>();
    for (const m of source.matchAll(CONTRACT_EXPORT)) {
      wired.set(m[1], { helper: m[2] as "route" | "streamRoute", endpointId: m[3] });
    }
    for (const m of source.matchAll(HTTP_METHOD_EXPORT)) {
      const w = wired.get(m[1]);
      result.push({
        file: path.relative(projectRoot, file).split(path.sep).join("/"),
        path: routePath,
        method: m[1],
        helper: w?.helper ?? null,
        endpointId: w?.endpointId ?? null,
      });
    }
  }
  return result;
}

/** 契約と route.ts のずれを文章で返す（空なら問題なし） */
export function findRouteContractViolations(exports: RouteExport[]): string[] {
  const registry = endpoints as Record<string, EndpointDefinition>;
  const problems: string[] = [];
  for (const r of exports) {
    const where = `${r.file} の ${r.method}`;
    if (!r.helper || !r.endpointId) {
      problems.push(`${where} は route(endpoints.xxx, ...) か streamRoute(endpoints.xxx, ...) で作ってください`);
      continue;
    }
    const e = registry[r.endpointId];
    if (!e) {
      problems.push(`${where} が参照する endpoints.${r.endpointId} は契約に存在しません`);
      continue;
    }
    if (e.method.toUpperCase() !== r.method) problems.push(`${where} は endpoints.${e.id}（${e.method.toUpperCase()}）とメソッドが違います`);
    if (e.path !== r.path) problems.push(`${where} は endpoints.${e.id}（${e.path}）とパスが違います（ファイルの場所: ${r.path}）`);
    const expectedHelper = e.response.kind === "sse" ? "streamRoute" : "route";
    if (r.helper !== expectedHelper) problems.push(`${where} は ${expectedHelper}() を使ってください（応答の種類: ${e.response.kind}）`);
  }
  const seen = new Map<string, string>();
  for (const r of exports) {
    if (!r.endpointId) continue;
    const prev = seen.get(r.endpointId);
    if (prev) problems.push(`endpoints.${r.endpointId} が ${prev} と ${r.file} の2か所で実装されています`);
    seen.set(r.endpointId, r.file);
  }
  return problems;
}

/** 実装済み／未実装のエンドポイント */
export function implementationStatus(exports: RouteExport[]) {
  const implemented = new Set(exports.map((r) => r.endpointId).filter(Boolean));
  return Object.values(endpoints as Record<string, EndpointDefinition>).map((e) => ({
    id: e.id,
    method: e.method.toUpperCase(),
    path: e.path,
    implemented: implemented.has(e.id),
  }));
}
