import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Premise } from "@/contracts/schemas";
import {
  CONSENT_TEXT,
  INTEREST_OPTIONS,
  OCCUPATION_OPTIONS,
  PEOPLE_NOTICE,
  PREMISE_EXAMPLES,
  PRIVACY_NOTICE,
  VALUE_OPTIONS,
} from "./copy";

describe("PREMISE_EXAMPLES と候補チップは、契約の長さに収まる", () => {
  it("「もしも」の例は6つで、どれも Premise を通る", () => {
    expect(PREMISE_EXAMPLES).toHaveLength(6);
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

  it("同意文と注意文は product.md の文言そのまま", () => {
    expect(product).toContain(CONSENT_TEXT);
    expect(product).toContain(PRIVACY_NOTICE);
  });

  it("身近な人の案内は設計書の文言", () => {
    expect(PEOPLE_NOTICE).toBe("あだ名や『友人A』などで登録してください");
  });
});
