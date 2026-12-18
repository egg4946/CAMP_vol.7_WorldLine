import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Premise } from "@/contracts/schemas";
import {
  consentText,
  INTEREST_OPTIONS,
  OCCUPATION_OPTIONS,
  PEOPLE_NOTICE,
  PREMISE_EXAMPLES,
  PREMISE_SHOWN_COUNT,
  PRIVACY_NOTICE,
  VALUE_OPTIONS,
} from "./copy";

describe("PREMISE_EXAMPLES と候補チップは、契約の長さに収まる", () => {
  it("「もしも」の候補は一度に出す数以上あり、重ならず、どれも Premise を通る", () => {
    expect(PREMISE_EXAMPLES.length).toBeGreaterThanOrEqual(PREMISE_SHOWN_COUNT);
    expect(new Set(PREMISE_EXAMPLES).size).toBe(PREMISE_EXAMPLES.length);
    for (const premise of PREMISE_EXAMPLES) {
      expect(Premise.safeParse(premise).success).toBe(true);
    }
  });

  it("職業は1〜50字、興味・価値観は1〜30字", () => {
    for (const o of OCCUPATION_OPTIONS) {
      expect(o.length).toBeGreaterThan(0);
      expect(o.length).toBeLessThanOrEqual(50);
    }
    for (const o of [...INTEREST_OPTIONS, ...VALUE_OPTIONS]) {
      expect(o.length).toBeGreaterThan(0);
      expect(o.length).toBeLessThanOrEqual(30);
    }
  });
});

describe("決まった文言は product.md と同じ", () => {
  const product = readFileSync(path.resolve(import.meta.dirname, "../../docs/product.md"), "utf8");

  it("同意文（送り先ごと）と注意文は product.md の文言そのまま", () => {
    for (const provider of ["groq", "gemini", "openai", "lmstudio", "mock"] as const) {
      expect(product, provider).toContain(consentText(provider));
    }
    expect(product).toContain(PRIVACY_NOTICE);
  });

  it("同意文は送り先と一致する（Groq以外で「保存されません」と書かない。外部に送らないものは外部と書かない）", () => {
    expect(consentText("groq")).toContain("Groq");
    expect(consentText("gemini")).toContain("Google");
    expect(consentText("openai")).toContain("OpenAI");
    for (const provider of ["gemini", "openai"] as const) expect(consentText(provider)).not.toContain("保存されません");
    for (const provider of ["lmstudio", "mock"] as const) expect(consentText(provider)).not.toContain("外部のAIサービス");
  });

  it("身近な人の案内は設計書の文言", () => {
    expect(PEOPLE_NOTICE).toBe("あだ名や『友人A』などで登録してください");
  });
});
