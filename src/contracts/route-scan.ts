/**
 * src/app 以下の Route Handler（route.*）をTypeScriptの構文解析で読み、契約（endpoints.ts）との対応を調べる。
 * テスト（contracts.test.ts）と npm run contract:status から使う。Node.js専用。
 *
 * 検査すること：
 * - Route Handler は route.ts だけ（.js / .tsx などは使わない）
 * - API（/api/...）の HTTPメソッドのエクスポートは、すべて `export const GET = route(endpoints.xxx, ...)` の形
 *   （再エクスポート・export * ・function宣言は、どの契約に結びつくか確かめられないので禁止）
 * - パスとメソッドが契約と一致する。ルートグループ (xxx) はパスから除く。catch-all と並列ルートは禁止
 * - 契約が available なら実装があり、planned なら実装が無い
 * - API以外のRoute Handlerは、許可したもの（Swagger UI）だけ
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import type { EndpointDefinition } from "./endpoint";
import { endpoints } from "./endpoints";

const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const ROUTE_FILE = /^route\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;

/** 契約の対象外で、存在してよい Route Handler（API ではないもの） */
export const NON_API_ROUTES: ReadonlySet<string> = new Set(["/api-docs", "/api-docs/{asset}"]);

export type RouteExport = {
  file: string;
  /** OpenAPI形式のパス（[id] → {id}）。不正なパスなら null */
  path: string | null;
  method: string;
  helper: "route" | "streamRoute" | null;
  endpointId: string | null;
};

export type RouteScan = {
  exports: RouteExport[];
  /** 構文や配置の問題（エクスポート単位でない問題） */
  problems: string[];
};

function toContractPath(segments: string[], problems: string[], file: string): string | null {
  const out: string[] = [];
  for (const s of segments) {
    if (/^\(.+\)$/.test(s)) continue; // ルートグループはURLに現れない
    if (s.startsWith("@")) {
      problems.push(`${file}：並列ルート（${s}）はAPIに使えません`);
      return null;
    }
    if (/^\[\[?\.\.\./.test(s)) {
      problems.push(`${file}：catch-all（${s}）は契約で表現できないので使えません`);
      return null;
    }
    const dynamic = /^\[(\w+)\]$/.exec(s);
    out.push(dynamic ? `{${dynamic[1]}}` : s);
  }
  return `/${out.join("/")}`;
}

/** `route(endpoints.xxx, ...)` / `streamRoute(endpoints.xxx, ...)` なら helper と id を返す */
function contractCall(node: ts.Expression | undefined): { helper: "route" | "streamRoute"; endpointId: string } | null {
  if (!node || !ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) return null;
  const helper = node.expression.text;
  if (helper !== "route" && helper !== "streamRoute") return null;
  const first = node.arguments[0];
  if (!first || !ts.isPropertyAccessExpression(first) || !ts.isIdentifier(first.expression) || first.expression.text !== "endpoints") {
    return null;
  }
  return { helper, endpointId: first.name.text };
}

/** 宣言で束縛される名前をすべて返す（分割代入の入れ子・配列もたどる） */
function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((el) => (ts.isBindingElement(el) ? boundNames(el.name) : []));
}

function hasExportModifier(node: ts.Node): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

function scanFile(source: string, file: string, routePath: string | null, problems: string[]): RouteExport[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const result: RouteExport[] = [];
  const push = (method: string, call: ReturnType<typeof contractCall>) =>
    result.push({ file, path: routePath, method, helper: call?.helper ?? null, endpointId: call?.endpointId ?? null });

  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt) && hasExportModifier(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && HTTP_METHODS.has(decl.name.text)) {
          push(decl.name.text, contractCall(decl.initializer));
        } else {
          // export const { POST } = handlers; のような分割代入（入れ子・配列を含む）も、HTTPメソッドなら契約外の公開として扱う
          for (const name of boundNames(decl.name)) if (HTTP_METHODS.has(name)) push(name, null);
        }
      }
    } else if (ts.isFunctionDeclaration(stmt) && hasExportModifier(stmt)) {
      if (stmt.name && HTTP_METHODS.has(stmt.name.text)) push(stmt.name.text, null);
    } else if (ts.isExportDeclaration(stmt)) {
      if (!stmt.exportClause) {
        problems.push(`${file}：export * は使えません（どのHTTPメソッドが公開されるか確かめられないため）`);
      } else if (ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          if (HTTP_METHODS.has(el.name.text)) push(el.name.text, null);
        }
      }
    } else if (ts.isExportAssignment(stmt)) {
      problems.push(`${file}：export default は使えません`);
    }
  }
  return result;
}

export function scanRouteExports(projectRoot: string): RouteScan {
  const appDir = path.join(projectRoot, "src", "app");
  const problems: string[] = [];
  const exports: RouteExport[] = [];

  const files = (existsSync(appDir) ? (readdirSync(appDir, { recursive: true }) as string[]) : [])
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => ROUTE_FILE.test(path.posix.basename(f)))
    // _で始まるフォルダ（プライベートフォルダ）はルートにならない
    .filter((f) => !f.split("/").some((s) => s.startsWith("_")))
    .sort();

  for (const rel of files) {
    const file = `src/app/${rel}`;
    if (path.posix.basename(rel) !== "route.ts") {
      problems.push(`${file}：Route Handler は route.ts にしてください`);
      continue;
    }
    const segments = path.posix.dirname(rel).split("/").filter((s) => s && s !== ".");
    const routePath = toContractPath(segments, problems, file);
    const fileExports = scanFile(readFileSync(path.join(appDir, rel), "utf8"), file, routePath, problems);

    if (routePath && !routePath.startsWith("/api/")) {
      if (!NON_API_ROUTES.has(routePath)) problems.push(`${file}：API以外のRoute Handler（${routePath}）は route-scan.ts の NON_API_ROUTES に登録が必要です`);
      continue; // 契約の対象外
    }
    exports.push(...fileExports);
  }
  return { exports, problems };
}

/** 契約と route.ts のずれを文章で返す（空なら問題なし） */
export function findRouteContractViolations(
  scan: RouteScan,
  // 検査に使う契約の一覧（既定は実際の契約）。テストで「planned のAPI」を作るために差し替えられる
  registry: Record<string, EndpointDefinition> = endpoints as Record<string, EndpointDefinition>,
): string[] {
  const problems = [...scan.problems];

  for (const r of scan.exports) {
    const where = `${r.file} の ${r.method}`;
    if (!r.helper || !r.endpointId) {
      problems.push(`${where} は export const ${r.method} = route(endpoints.xxx, ...) の形で書いてください（再エクスポートや function 宣言は不可）`);
      continue;
    }
    const e = registry[r.endpointId];
    if (!e) {
      problems.push(`${where} が参照する endpoints.${r.endpointId} は契約に存在しません`);
      continue;
    }
    if (e.method.toUpperCase() !== r.method) problems.push(`${where} は endpoints.${e.id}（${e.method.toUpperCase()}）とメソッドが違います`);
    if (r.path !== null && e.path !== r.path) problems.push(`${where} は endpoints.${e.id}（${e.path}）とパスが違います（ファイルの場所: ${r.path}）`);
    const expectedHelper = e.response.kind === "sse" ? "streamRoute" : "route";
    if (r.helper !== expectedHelper) problems.push(`${where} は ${expectedHelper}() を使ってください（応答の種類: ${e.response.kind}）`);
  }

  const implementedBy = new Map<string, string>();
  for (const r of scan.exports) {
    if (!r.endpointId) continue;
    const prev = implementedBy.get(r.endpointId);
    if (prev) problems.push(`endpoints.${r.endpointId} が ${prev} と ${r.file} の2か所で実装されています`);
    implementedBy.set(r.endpointId, r.file);
  }

  for (const e of Object.values(registry)) {
    const implemented = implementedBy.has(e.id);
    if (e.availability === "available" && !implemented) {
      problems.push(`endpoints.${e.id} は availability: "available" なのに実装（route.ts）がありません`);
    }
    if (e.availability === "planned" && implemented) {
      problems.push(`endpoints.${e.id} を実装したら、契約の availability を "available" に変えてください（${implementedBy.get(e.id)}）`);
    }
  }
  return problems;
}

/** 実装済み／未実装のエンドポイント */
export function implementationStatus(scan: RouteScan) {
  const implemented = new Set(scan.exports.map((r) => r.endpointId).filter(Boolean));
  return Object.values(endpoints as Record<string, EndpointDefinition>).map((e) => ({
    id: e.id,
    method: e.method.toUpperCase(),
    path: e.path,
    availability: e.availability,
    implemented: implemented.has(e.id),
  }));
}
