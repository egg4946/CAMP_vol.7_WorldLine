/**
 * 契約の整合性テスト。ここが落ちたら「契約・実装・OpenAPIのどれかがずれている」。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ActionInterpretationOutput, ChoicesOutput, InitialWorldOutput } from "./ai";
import type { EndpointDefinition } from "./endpoint";
import { endpoints } from "./endpoints";
import { serializeOpenApiDocument } from "./openapi";
import { findRouteContractViolations, scanRouteExports } from "./route-scan";
import { ERROR_STATUS } from "./errors";
import { errorCodesOf, streamErrorCodesOf } from "./endpoint";
import {
  AdvanceRequest,
  ChoiceTaken,
  CreatePersonaRequest,
  Id,
  PublicWorldState,
  TurnStreamEvent,
  UpdatePersonaRequest,
  WorldNode,
} from "./schemas";

const root = path.resolve(import.meta.dirname, "../..");
const REQUEST_ID = "6f1c2b9e-3c1a-4c55-9a3e-2f6d8b7a1c40";
const intent = { kind: "talk", targetCharacterId: null, factId: null, approach: "normal", summary: "話しかける" } as const;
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

  it("クエリは単一の値（文字列・数値・真偽値）だけ（配列やオブジェクトの表現は未決定のため禁止）", () => {
    for (const [key, e] of all) {
      if (!e.query) continue;
      const json = z.toJSONSchema(e.query, { io: "input" }) as { properties?: Record<string, { type?: string }> };
      for (const [name, prop] of Object.entries(json.properties ?? {})) {
        expect(["string", "number", "integer", "boolean"], `${key}.${name}`).toContain(prop.type);
      }
    }
  });

  it("ストリームは error を終端イベントに含み、error イベントを契約で表現できる", () => {
    for (const [key, e] of all) {
      if (e.response.kind !== "sse") continue;
      expect(e.response.terminalEventTypes, key).toContain("error");
      expect(e.response.schema.safeParse({ type: "error", error: { code: "INTERNAL_ERROR", message: "x" } }).success, key).toBe(true);
    }
  });

  it("Cookieを発行するのは createPersona だけ", () => {
    expect(all.filter(([, e]) => e.player === "issue").map(([k]) => k)).toEqual(["createPersona"]);
  });
});

describe("AIの出力とAPIの入力がつながる", () => {
  it("IDの制約がAI出力とAPI入力で同じ（境界値）", () => {
    for (const id of ["a", "x".repeat(100)]) expect(Id.safeParse(id).success, `len=${id.length}`).toBe(true);
    for (const id of ["", "x".repeat(101)]) expect(Id.safeParse(id).success, `len=${id.length}`).toBe(false);
  });

  it("AIが返した選択肢のIDは、そのまま次のターンの choiceId に渡せる", () => {
    const outputs = [
      ChoicesOutput.parse({
        choices: [
          { id: "a", label: "A", kind: "persona_aligned", intent },
          { id: "x".repeat(100), label: "B", kind: "unexpected", intent },
        ],
      }).choices,
    ];
    for (const choices of outputs) {
      for (const c of choices) expect(AdvanceRequest.safeParse({ requestId: REQUEST_ID, action: { type: "choice", choiceId: c.id } }).success, c.id).toBe(true);
    }
  });

  it("空のID・重複したIDの選択肢はAI出力の時点で拒否する", () => {
    const bad = [
      [{ id: "", label: "A", kind: "persona_aligned", intent }, { id: "b", label: "B", kind: "unexpected", intent }],
      [{ id: "same", label: "A", kind: "persona_aligned", intent }, { id: "same", label: "B", kind: "unexpected", intent }],
    ];
    for (const choices of bad) {
      expect(ChoicesOutput.safeParse({ choices }).success).toBe(false);
      expect(InitialWorldOutput.shape.choices.safeParse(choices).success).toBe(false);
    }
  });
});

describe("行動で未来が変わるターンの契約（設計書 2026-12-03）", () => {
  it("選択肢は行動の形（intent）を必ず持つ。feasible は選択肢には無い", () => {
    const choices = [
      { id: "a", label: "A", kind: "persona_aligned" },
      { id: "b", label: "B", kind: "unexpected" },
    ];
    expect(ChoicesOutput.safeParse({ choices }).success).toBe(false);
    const withIntent = choices.map((c) => ({ ...c, intent: { ...intent, feasible: false } }));
    const parsed = ChoicesOutput.parse({ choices: withIntent });
    expect(parsed.choices[0].intent).not.toHaveProperty("feasible");
  });

  it("自由入力の読み替えの出力は { intent, feasible }", () => {
    expect(ActionInterpretationOutput.safeParse({ intent, feasible: true }).success).toBe(true);
    expect(ActionInterpretationOutput.safeParse({ ...intent, feasible: true }).success).toBe(false);
  });

  it("初期世界のAI出力には数値を含めない（登場人物の信頼・主人公の数値はプログラムが決める）", () => {
    const character = InitialWorldOutput.shape.characters.element;
    expect(Object.keys(character.shape)).not.toContain("trust");
    expect(Object.keys(character.shape)).not.toContain("registeredPersonId");
    expect(Object.keys(InitialWorldOutput.shape.protagonist.shape)).not.toContain("stats");
  });

  it("身近な人：呼び名は20文字まで、省略すると []、更新で同じIDが2回・未知の項目があれば拒否", () => {
    const base = { occupation: "大学生", interests: ["ゲーム"], values: ["自由"] };
    expect(CreatePersonaRequest.parse(base).people).toEqual([]);
    const person = { nickname: "タク", relation: "friend", note: "お調子者" };
    expect(CreatePersonaRequest.safeParse({ ...base, people: [person] }).success).toBe(true);
    expect(CreatePersonaRequest.safeParse({ ...base, people: [{ ...person, nickname: "あ".repeat(21) }] }).success).toBe(false);
    expect(CreatePersonaRequest.safeParse({ ...base, people: [{ ...person, realName: "山田太郎" }] }).success).toBe(false);
    expect(UpdatePersonaRequest.safeParse({ people: [] }).success).toBe(true);
    expect(UpdatePersonaRequest.safeParse({ people: [{ ...person, id: "p-1" }, { ...person, id: "p-1" }] }).success).toBe(false);
    expect(UpdatePersonaRequest.safeParse({ people: [{ ...person, id: "x".repeat(91) }] }).success).toBe(false);
  });

  it("ターンを進めるリクエストは requestId（UUID）を必ず持つ", () => {
    const action = { type: "free_text", text: "様子を見る" };
    expect(AdvanceRequest.safeParse({ action }).success).toBe(false);
    expect(AdvanceRequest.safeParse({ requestId: "abc", action }).success).toBe(false);
    expect(AdvanceRequest.safeParse({ requestId: REQUEST_ID, action }).success).toBe(true);
  });

  it("再送のエラー：REQUEST_IN_PROGRESS（409・再試行してよい）はターンのAPIだけ、CONFLICT は人物像の更新でも返る", () => {
    expect(ERROR_STATUS.REQUEST_IN_PROGRESS).toBe(409);
    expect(errorCodesOf(endpoints.advanceWorldNode)).toEqual(expect.arrayContaining(["REQUEST_IN_PROGRESS", "CONFLICT"]));
    expect(errorCodesOf(endpoints.createPersona)).not.toContain("REQUEST_IN_PROGRESS");
    expect(errorCodesOf(endpoints.updatePersona)).toContain("CONFLICT");
  });

  it("REQUEST_IN_PROGRESS はストリームを始める前の409だけ。ストリームの error イベントでは使えない", () => {
    expect(errorCodesOf(endpoints.advanceWorldNode)).toContain("REQUEST_IN_PROGRESS");
    expect(streamErrorCodesOf(endpoints.advanceWorldNode)).not.toContain("REQUEST_IN_PROGRESS");
    expect(streamErrorCodesOf(endpoints.advanceWorldNode)).toEqual(expect.arrayContaining(["AI_BUSY", "AI_TIMEOUT", "INTERNAL_ERROR"]));
    expect(TurnStreamEvent.safeParse({ type: "error", error: { code: "REQUEST_IN_PROGRESS", message: "x" } }).success).toBe(false);
    expect(TurnStreamEvent.safeParse({ type: "error", error: { code: "AI_BUSY", message: "x" } }).success).toBe(true);
  });

  it("入力不正・対象なし・選択肢不在・再送の内容不一致（VALIDATION_ERROR・NOT_FOUND・CONFLICT）も開始前だけ。ストリームの途中はAIのエラーと内部エラーだけ", () => {
    expect([...streamErrorCodesOf(endpoints.advanceWorldNode)].sort()).toEqual(
      ["AI_BUSY", "AI_INVALID_OUTPUT", "AI_TIMEOUT", "AI_UNAVAILABLE", "INTERNAL_ERROR"].sort(),
    );
    for (const code of ["VALIDATION_ERROR", "NOT_FOUND", "CONFLICT"]) {
      expect(errorCodesOf(endpoints.advanceWorldNode), code).toContain(code);
      expect(TurnStreamEvent.safeParse({ type: "error", error: { code, message: "x" } }).success, code).toBe(false);
    }
  });

  it("ストリームの error イベントのコードの一覧（Swagger）は、streamErrorCodesOf と一致する", () => {
    const doc = JSON.parse(serializeOpenApiDocument()) as { components: { schemas: Record<string, { properties: { code: { enum: string[] } } }> } };
    expect([...doc.components.schemas.StreamErrorBody.properties.code.enum].sort()).toEqual([...streamErrorCodesOf(endpoints.advanceWorldNode)].sort());
  });

  it("通常のターンでは、done の前に action_resolved が必ず届く（done だけの再送は例外）", () => {
    const response = endpoints.advanceWorldNode.response;
    expect(response.kind === "sse" && response.requiredBeforeSuccess).toEqual({ success: "done", eventTypes: ["action_resolved"] });
  });

  it("ストリームに行動の結果（action_resolved）が届く", () => {
    expect(TurnStreamEvent.safeParse({ type: "action_resolved", action: { summary: "打ち明けた", level: "partial" } }).success).toBe(true);
    expect(TurnStreamEvent.safeParse({ type: "action_resolved", action: { summary: "打ち明けた", level: "great" } }).success).toBe(false);
  });

  it("応答の ChoiceTaken は、余分な項目（保存してある intent など）を取り除いて受け付ける（応答はリクエストと違い厳格にしない）", () => {
    const stored = { type: "choice", choiceId: "c1", label: "A", kind: "persona_aligned", intent };
    expect(ChoiceTaken.parse(stored)).toEqual({ type: "choice", choiceId: "c1", label: "A" });
    expect(ChoiceTaken.safeParse({ type: "free_text", text: "x", extra: 1 }).success).toBe(true);
  });

  it("Persona の people は、Swagger で RegisteredPerson として参照される", () => {
    const doc = JSON.parse(serializeOpenApiDocument()) as { components: { schemas: Record<string, { properties?: Record<string, { items?: { $ref?: string } }> }> } };
    expect(doc.components.schemas.Persona.properties?.people?.items?.$ref).toBe("#/components/schemas/RegisteredPerson");
  });

  it("ターンが返す選択肢は id・label・kind だけ（行動の形 intent はサーバーの中だけで使う）", () => {
    const element = WorldNode.shape.choices.element;
    expect(Object.keys(element.shape).sort()).toEqual(["id", "kind", "label"]);
  });

  it("ターンが返す状態は公開用（観測者に見せない内部の材料を含まない）", () => {
    expect(WorldNode.shape.state).toBe(PublicWorldState);
    const keys = Object.keys(PublicWorldState.shape);
    for (const hidden of ["threads", "facts"]) expect(keys, hidden).not.toContain(hidden);
    for (const shown of ["protagonist", "characters", "bonds", "eventHistory", "pendingDecision", "currentDate"]) expect(keys, shown).toContain(shown);
    const characterKeys = Object.keys(PublicWorldState.shape.characters.element.shape);
    for (const hidden of ["knownFactIds", "goals", "memories"]) expect(characterKeys, hidden).not.toContain(hidden);
    expect(characterKeys).toContain("trust");
    expect(Object.keys(PublicWorldState.shape.protagonist.shape)).toContain("stats");
  });
});

describe("route.ts と契約の対応", () => {
  it("このリポジトリの Route Handler はすべて契約どおり", () => {
    expect(findRouteContractViolations(scanRouteExports(root))).toEqual([]);
  });

  describe("違反を検出できる（実際のファイルで検査）", () => {
    const tmp = mkdtempSync(path.join(tmpdir(), "worldline-route-scan-"));
    afterAll(() => rmSync(tmp, { recursive: true, force: true }));

    let n = 0;
    /** 一時ディレクトリに src/app 以下のファイルを作り、そのディレクトリを返す */
    function writeFiles(files: Record<string, string>): string {
      const dir = path.join(tmp, String(n++));
      for (const [rel, content] of Object.entries(files)) {
        const file = path.join(dir, "src", "app", rel);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, content);
      }
      return dir;
    }
    /** 一時ディレクトリに src/app 以下のファイルを作り、検査結果を返す */
    function scan(files: Record<string, string>): string[] {
      return findRouteContractViolations(scanRouteExports(writeFiles(files)));
    }
    /** 今 available な契約すべてを、正しい形で実装した route.ts（各検査の土台。実装済みのAPIが増えても土台は違反なしのまま） */
    const available: Record<string, string> = {};
    for (const e of Object.values(endpoints) as EndpointDefinition[]) {
      if (e.availability !== "available") continue;
      const file = `${e.path.slice(1).replace(/\{(\w+)\}/g, "[$1]")}/route.ts`;
      const helper = e.response.kind === "sse" ? "streamRoute" : "route";
      available[file] = `${available[file] ?? ""}export const ${e.method.toUpperCase()} = ${helper}(endpoints.${e.id}, async () => x);\n`;
    }

    it("正しい形なら問題なし（ルートグループはパスから除かれる）", () => {
      expect(scan(Object.fromEntries(Object.entries(available).map(([file, content]) => [`(public)/${file}`, content])))).toEqual([]);
    });

    it("available なのに実装が無い", () => {
      expect(scan({}).join("\n")).toMatch(/getHealth.*available.*ありません/);
    });

    it("planned なのに実装がある", () => {
      // 実際の契約はすべて available になった（B-7）ので、listWorlds を planned にした一覧で検査する
      const registry = { ...(endpoints as Record<string, EndpointDefinition>), listWorlds: { ...endpoints.listWorlds, availability: "planned" as const } };
      const got = findRouteContractViolations(scanRouteExports(writeFiles(available)), registry);
      expect(got.join("\n")).toMatch(/listWorlds.*"available" に変えて/);
    });

    it("function 宣言・名前付き再エクスポート・別名エクスポートは不可", () => {
      const got = scan({
        ...available,
        "api/a/route.ts": "export async function GET() {}",
        "api/b/route.ts": 'export { GET } from "./impl";',
        "api/c/route.ts": "const handler = route(endpoints.listWorlds, f); export { handler as POST };",
      }).join("\n");
      expect(got).toMatch(/api\/a\/route\.ts の GET .*形で書いて/);
      expect(got).toMatch(/api\/b\/route\.ts の GET .*形で書いて/);
      expect(got).toMatch(/api\/c\/route\.ts の POST .*形で書いて/);
    });

    it("分割代入でエクスポートしたHTTPハンドラーも検査対象にする（契約外のルートを見落とさない）", () => {
      const got = scan({ ...available, "api/x/route.ts": "const handlers = { POST: () => 1 };\nexport const { POST } = handlers;" }).join("\n");
      expect(got).toMatch(/api\/x\/route\.ts/);
      // 入れ子の分割代入・配列の分割代入も見落とさない
      const nested = scan({ ...available, "api/y/route.ts": "const h = { a: { PATCH: () => 1 } };\nexport const { a: { PATCH } } = h;" }).join("\n");
      expect(nested).toMatch(/api\/y\/route\.ts/);
      const array = scan({ ...available, "api/z/route.ts": "const h = [() => 1];\nexport const [DELETE] = h;" }).join("\n");
      expect(array).toMatch(/api\/z\/route\.ts/);
    });

    it("export * と export default は不可", () => {
      const got = scan({ ...available, "api/a/route.ts": 'export * from "./impl";', "api/b/route.ts": "export default {};" }).join("\n");
      expect(got).toMatch(/export \*/);
      expect(got).toMatch(/export default/);
    });

    it("メソッド・パス・ヘルパーの不一致、存在しない契約", () => {
      const got = scan({
        ...available,
        "api/system/health2/route.ts": "export const GET = route(endpoints.getHealth, f);",
        "api/worlds/route.ts": "export const DELETE = route(endpoints.listWorlds, f);",
        "api/worlds/[worldId]/nodes/[nodeId]/advance/route.ts": "export const POST = route(endpoints.advanceWorldNode, f);",
        "api/x/route.ts": "export const GET = route(endpoints.noSuchEndpoint, f);",
      }).join("\n");
      expect(got).toMatch(/health2.*パスが違います/);
      expect(got).toMatch(/2か所で実装/);
      expect(got).toMatch(/DELETE は endpoints\.listWorlds（GET）とメソッドが違います/);
      expect(got).toMatch(/advance.*streamRoute\(\) を使って/);
      expect(got).toMatch(/noSuchEndpoint は契約に存在しません/);
    });

    it("route.ts 以外の拡張子・catch-all・並列ルート・登録されていないAPI外のRoute Handler", () => {
      const got = scan({
        ...available,
        "api/a/route.js": "export const GET = 1;",
        "api/b/[...rest]/route.ts": "export const GET = route(endpoints.listWorlds, f);",
        "api/@slot/c/route.ts": "export const GET = route(endpoints.listWorlds, f);",
        "feed/route.ts": "export function GET() {}",
      }).join("\n");
      expect(got).toMatch(/route\.js：Route Handler は route\.ts に/);
      expect(got).toMatch(/catch-all/);
      expect(got).toMatch(/並列ルート/);
      expect(got).toMatch(/\/feed.*NON_API_ROUTES/);
    });

    it("プライベートフォルダ（_xxx）の route.ts はルートではないので対象外", () => {
      expect(scan({ ...available, "api/_lib/route.ts": "export async function GET() {}" })).toEqual([]);
    });
  });
});

describe("docs/openapi.json", () => {
  it("契約から生成した内容と一致する（古ければ npm run openapi）", () => {
    const current = readFileSync(path.join(root, "docs", "openapi.json"), "utf8").replace(/\r\n/g, "\n");
    expect(current === serializeOpenApiDocument(), "docs/openapi.json が古いです。npm run openapi を実行してください").toBe(true);
  });

  it("リクエストの形は、OpenAPIでも未知の項目を受け付けない（実行時の検証と受理範囲をそろえる）", () => {
    type Schema = { type?: string; additionalProperties?: unknown; oneOf?: Schema[]; anyOf?: Schema[] };
    const doc = JSON.parse(serializeOpenApiDocument()) as { components: { schemas: Record<string, Schema> } };
    const requests = Object.entries(doc.components.schemas).filter(([name]) => name.endsWith("Request"));
    expect(requests.length).toBeGreaterThan(3);
    for (const [name, schema] of requests) {
      // 選択肢型（oneOf / anyOf）は、各選択肢が未知の項目を受け付けないこと
      const objects = schema.oneOf ?? schema.anyOf ?? [schema];
      for (const object of objects) expect(object.additionalProperties, name).toBe(false);
    }
  });

  it("UpdatePersonaRequest：未知の項目だけ・空のリクエストは、実行時も受け付けない", () => {
    expect(UpdatePersonaRequest.safeParse({ unknown: 1 }).success).toBe(false);
    expect(UpdatePersonaRequest.safeParse({ occupation: "大学生", unknown: 1 }).success).toBe(false);
    expect(UpdatePersonaRequest.safeParse({}).success).toBe(false);
    // 値が undefined の項目は、JSONにすると消えるので「変更なし」と同じ（送る前の検証とサーバーの判定をそろえる）
    expect(UpdatePersonaRequest.safeParse({ occupation: undefined }).success).toBe(false);
  });
});
