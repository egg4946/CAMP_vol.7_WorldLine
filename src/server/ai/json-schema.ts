import { z } from "zod";

type Node = Record<string, unknown>;

/** strict のときに外す記述（長さ・個数・範囲・書式は、生成後の zod の検証で必ず確かめる） */
const STRICT_DROPPED = new Set(["minLength", "pattern", "format", "minItems", "maxItems", "minimum", "maximum"]);

/**
 * LLMの生成を縛るためのJSON Schemaを、zodスキーマから作る。
 *
 * 常に：文字列の maxLength を外す。
 *   LM Studio（llama.cpp）は maxLength を文法の繰り返し回数に展開するので、多くの欄に付けると文法が大きくなる。
 *   実機で速度を確認した（1回22〜28秒）のは maxLength の無いスキーマなので、生成時の文法はそれと同じに保つ。
 *
 * strict（Groqの strict モード）のとき：Groqが受け付ける記述だけにする。
 *   - すべての object に additionalProperties: false を付け、required をすべての欄にする
 *   - oneOf → anyOf、const → enum 1件
 *   - 空配列しか許さない欄（z.never の配列）→ 文字列の配列（空以外は生成後の zod が拒否する）
 *
 * どちらでも、生成した出力は必ず zod で検証し、違反していれば作り直す。
 */
export function toGenerationJsonSchema(schema: z.ZodType, options: { strict: boolean }): Node {
  const { $schema: _ignored, ...root } = z.toJSONSchema(schema) as Node;
  return convert(root, options.strict) as Node;
}

function convert(node: unknown, strict: boolean): unknown {
  if (Array.isArray(node)) return node.map((item) => convert(item, strict));
  if (node === null || typeof node !== "object") return node;

  const out: Node = {};
  for (const [key, value] of Object.entries(node as Node)) {
    if (key === "maxLength") continue;
    if (strict && STRICT_DROPPED.has(key)) continue;
    if (strict && key === "oneOf") {
      out.anyOf = convert(value, strict);
    } else if (strict && key === "const") {
      out.enum = [value];
    } else if (strict && key === "items" && isNever(value)) {
      out.items = { type: "string", enum: [""] };
    } else {
      out[key] = convert(value, strict);
    }
  }
  if (strict && out.type === "object" && out.properties && typeof out.properties === "object") {
    out.additionalProperties = false;
    out.required = Object.keys(out.properties);
  }
  return out;
}

/** z.never() の JSON Schema（{ not: {} }） */
function isNever(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.keys(value).length === 1 &&
    JSON.stringify((value as Node).not) === "{}"
  );
}
