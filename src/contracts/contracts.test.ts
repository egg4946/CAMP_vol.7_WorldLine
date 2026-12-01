/**
 * 契約の整合性テスト。ここが落ちたら「契約・実装・OpenAPIのどれかがずれている」。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { EndpointDefinition } from "./endpoint";
import { endpoints } from "./endpoints";
import { serializeOpenApiDocument } from "./openapi";
import { findRouteContractViolations, scanRouteExports, type RouteExport } from "./route-scan";

const root = path.resolve(import.meta.dirname, "../..");
const all = Object.entries(endpoints as Record<string, EndpointDefinition>);

describe("endpoints（契約の登録内容）", () => {
  it("キーと id が一致する", () => {
    for (const [key, e] of all) expect(e.id, key).toBe(key);
  });

  it("メソッドとパスの組み合わせが重複しない", () => {
    const keys = all.map(([, e]) => `${e.method} ${e.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("パスの {name} と params のキーが一致する", () => {
    for (const [key, e] of all) {
      const inPath = [...e.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      const inSchema = Object.keys(e.params?.shape ?? {}).sort();
      expect(inSchema, key).toEqual(inPath);
    }
  });

  it("GETはボディを持たない", () => {
    for (const [key, e] of all) if (e.method === "get") expect(e.body, key).toBeUndefined();
  });

  it("パスは小文字とハイフンだけで、末尾にスラッシュが無い", () => {
    for (const [key, e] of all) expect(e.path, key).toMatch(/^\/api(\/([a-z0-9-]+|\{[a-zA-Z]+\}))+$/);
  });
});

describe("route.ts と契約の対応", () => {
  it("src/app/api の route.ts はすべて契約どおりに作られている", () => {
    expect(findRouteContractViolations(scanRouteExports(root))).toEqual([]);
  });

  it("違反を検出できる（検査そのもののテスト）", () => {
    const bad: RouteExport[] = [
      { file: "a/route.ts", path: "/api/system/health", method: "GET", helper: null, endpointId: null },
      { file: "b/route.ts", path: "/api/system/health", method: "POST", helper: "route", endpointId: "getHealth" },
      { file: "c/route.ts", path: "/api/x", method: "GET", helper: "route", endpointId: "getHealth" },
      { file: "d/route.ts", path: "/api/worlds/{worldId}/nodes/{nodeId}/advance", method: "POST", helper: "route", endpointId: "advanceWorldNode" },
      { file: "e/route.ts", path: "/api/x", method: "GET", helper: "route", endpointId: "noSuchEndpoint" },
    ];
    const problems = findRouteContractViolations(bad);
    expect(problems.some((p) => p.includes("a/route.ts") && p.includes("route(endpoints.xxx"))).toBe(true);
    expect(problems.some((p) => p.includes("b/route.ts") && p.includes("メソッド"))).toBe(true);
    expect(problems.some((p) => p.includes("c/route.ts") && p.includes("パス"))).toBe(true);
    expect(problems.some((p) => p.includes("d/route.ts") && p.includes("streamRoute()"))).toBe(true);
    expect(problems.some((p) => p.includes("e/route.ts") && p.includes("存在しません"))).toBe(true);
    expect(problems.some((p) => p.includes("2か所"))).toBe(true);
  });
});

describe("docs/openapi.json", () => {
  it("契約から生成した内容と一致する（古ければ npm run openapi）", () => {
    const current = readFileSync(path.join(root, "docs", "openapi.json"), "utf8").replace(/\r\n/g, "\n");
    expect(current === serializeOpenApiDocument(), "docs/openapi.json が古いです。npm run openapi を実行してください").toBe(true);
  });
});
