import { describe, expect, it } from "vitest";
import { z } from "zod";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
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
    const { $schema: _ignored, ...expected } = z.toJSONSchema(schema) as Node;
    const props = expected.properties as Record<string, Node>;
    const { maxLength: _max, ...name } = props.name;
    expect(toGenerationJsonSchema(schema, { strict: false })).toEqual({ ...expected, properties: { ...props, name } });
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
