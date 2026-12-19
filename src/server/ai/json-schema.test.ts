import { describe, expect, it } from "vitest";
import { z } from "zod";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { buildActionIntentSchema, buildChoicesOutputSchema, buildInterpretationSchema } from "@/lib/engine/action-schema";
import { buildInitialWorldSchema } from "@/lib/engine/initial-world-schema";
import { buildSimulationOutputSchema } from "@/lib/engine/simulation-schema";
import { toGenerationJsonSchema } from "./json-schema";

type Node = Record<string, unknown>;

/** スキーマの中のすべてのオブジェクト（JSONの節）を順に返す */
function* walk(node: unknown): Generator<Node> {
  if (Array.isArray(node)) {
    for (const item of node) yield* walk(item);
    return;
  }
  if (node === null || typeof node !== "object") return;
  yield node as Node;
  for (const value of Object.values(node)) yield* walk(value);
}

const simulationSchema = () => buildSimulationOutputSchema(sampleState(), samplePersona());

describe("toGenerationJsonSchema: strict=false", () => {
  it("maxLength と $schema だけが消え、ほかは z.toJSONSchema と同じ", () => {
    const schema = z.object({ name: z.string().min(1).max(10), tags: z.array(z.string()).max(3) });
    const expected = structuredClone(z.toJSONSchema(schema)) as Node;
    delete expected.$schema;
    delete (expected.properties as Record<string, Node>).name.maxLength;
    expect(toGenerationJsonSchema(schema, { strict: false })).toEqual(expected);
  });
});

describe("toGenerationJsonSchema: strict=true", () => {
  it("イベント候補のスキーマから、Groqのstrictで使えない記述がすべて消える", () => {
    const text = JSON.stringify(toGenerationJsonSchema(simulationSchema(), { strict: true }));
    for (const word of ['"oneOf"', '"const"', '"not"', '"minItems"', '"maxItems"', '"maxLength"', '"minLength"', '"$schema"', '"pattern"', '"format"', '"minimum"', '"maximum"']) {
      expect(text).not.toContain(word);
    }
  });

  it("すべてのobjectで additionalProperties が false、required が properties のキーと一致する", () => {
    const objects = [...walk(toGenerationJsonSchema(simulationSchema(), { strict: true }))].filter((n) => n.type === "object");
    expect(objects.length).toBeGreaterThan(3);
    for (const node of objects) {
      expect(node.additionalProperties).toBe(false);
      expect([...(node.required as string[])].sort()).toEqual(Object.keys(node.properties as Node).sort());
    }
  });

  it("z.literal は enum 1件になる", () => {
    expect(toGenerationJsonSchema(z.literal("add_fact"), { strict: true })).toEqual({ type: "string", enum: ["add_fact"] });
  });

  it("discriminatedUnion の oneOf は anyOf になる", () => {
    const schema = z.discriminatedUnion("type", [z.object({ type: z.literal("a") }), z.object({ type: z.literal("b") })]);
    const got = toGenerationJsonSchema(schema, { strict: true });
    expect(got.oneOf).toBeUndefined();
    expect(got.anyOf).toHaveLength(2);
  });

  it("空配列しか許さない欄（z.never の配列）は、文字列の配列に置き換える", () => {
    const got = toGenerationJsonSchema(z.object({ ids: z.array(z.never()).max(0) }), { strict: true });
    expect((got.properties as Record<string, Node>).ids).toEqual({ type: "array", items: { type: "string", enum: [""] } });
  });

  it("nullable な数値は type: [number, null] のまま残る", () => {
    const got = toGenerationJsonSchema(z.object({ money: z.number().nullable() }), { strict: true });
    expect((got.properties as Record<string, Node>).money).toEqual({ type: ["number", "null"] });
  });

  it("任意の欄（optional）も required に入る", () => {
    const got = toGenerationJsonSchema(z.object({ a: z.string(), b: z.string().optional() }), { strict: true });
    expect(got.required).toEqual(["a", "b"]);
  });
});

describe("toGenerationJsonSchema: strict=true（行動で未来が変わるターンのスキーマ）", () => {
  const seed = { category: "relationship" as const, characterIds: ["npc-a", "npc-prof"], threadId: "th-1", causeEventIds: ["ev-2"], withoutProtagonist: true };
  const schemas = {
    seed: () => buildSimulationOutputSchema(sampleState(), samplePersona(), { seed }),
    intent: () => buildActionIntentSchema(sampleState()),
    choices: () => buildChoicesOutputSchema(sampleState(), { abilityRule: "require" }),
    interpretation: () => buildInterpretationSchema(sampleState()),
    // 初期の世界（身近な人8人＝上限いっぱい）
    initialWorld: () =>
      buildInitialWorldSchema({
        ...samplePersona(),
        people: Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`.padEnd(90, "x"), nickname: `友人${i}`, relation: "friend" as const, note: "" })),
      }),
  };

  for (const [name, build] of Object.entries(schemas)) {
    it(`seed つきのスキーマ・行動の形・選択肢のスキーマを strict に変換しても、使えない記述が残らない（${name}）`, () => {
      const json = toGenerationJsonSchema(build(), { strict: true });
      const text = JSON.stringify(json);
      for (const word of ['"oneOf"', '"const"', '"not"', '"minItems"', '"maxItems"', '"maxLength"', '"minLength"', '"$schema"', '"pattern"', '"format"', '"minimum"', '"maximum"', '"prefixItems"', '"items":false']) {
        expect(text).not.toContain(word);
      }
      for (const node of [...walk(json)].filter((n) => n.type === "object")) {
        expect(node.additionalProperties).toBe(false);
        expect([...(node.required as string[])].sort()).toEqual(Object.keys(node.properties as Node).sort());
      }
    });
  }
});

describe("toGenerationJsonSchema: strict=true（null も取れる列挙）", () => {
  // Groqのstrictは anyOf: [{ enum: [1件] }, { type: "null" }] を正しく検証できず、列挙の値を出しても json_validate_failed にする（2026-12-05に実機で確認）
  it("null も取れる列挙は、anyOf ではなく type: [\"string\", \"null\"] と enum（null を含む）にする（値が1件でも）", () => {
    for (const values of [["fact-ability"], ["a", "b"]] as [string, ...string[]][]) {
      const got = toGenerationJsonSchema(z.object({ id: z.enum(values).nullable().describe("説明") }), { strict: true });
      const id = (got.properties as Record<string, Node>).id;
      expect(id).toEqual({ type: ["string", "null"], enum: [...values, null], description: "説明" });
    }
  });

  it("strict=false では変えない（LM Studio の文法制約は anyOf のままで動く）", () => {
    const got = toGenerationJsonSchema(z.object({ id: z.enum(["a"]).nullable() }), { strict: false });
    expect((got.properties as Record<string, Node>).id.anyOf).toBeDefined();
  });

  it("nullableEnum: \"anyOf\"（Gemini・OpenAI）では、列挙と null を anyOf の別の枝のまま残す（値が1件でも。enum に null を入れない）", () => {
    for (const values of [["fact-ability"], ["a", "b"]] as [string, ...string[]][]) {
      const got = toGenerationJsonSchema(z.object({ id: z.enum(values).nullable() }), { strict: true, nullableEnum: "anyOf" });
      const id = (got.properties as Record<string, Node>).id;
      expect(id).toEqual({ anyOf: [{ type: "string", enum: values }, { type: "null" }] });
    }
  });

  it("nullableEnum: \"typeArray\" は省略したときと同じ", () => {
    const schema = buildActionIntentSchema(sampleState());
    expect(toGenerationJsonSchema(schema, { strict: true, nullableEnum: "typeArray" })).toEqual(toGenerationJsonSchema(schema, { strict: true }));
  });

  it("行動の形のスキーマ（知っている事実が1件だけ）でも、anyOf が残らない", () => {
    const text = JSON.stringify(toGenerationJsonSchema(buildActionIntentSchema(sampleState()), { strict: true }));
    expect(text).not.toContain('"anyOf"');
  });
});

