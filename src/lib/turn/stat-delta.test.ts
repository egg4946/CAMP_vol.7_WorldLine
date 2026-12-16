import { describe, expect, it } from "vitest";
import { statDeltas, trustDeltas, trustOf } from "./stat-delta";

describe("statDeltas", () => {
  const next = { stamina: 60, morale: 50, reputation: 52, mastery: 10 };

  it("prev が null なら null", () => {
    expect(statDeltas(null, next)).toBeNull();
  });

  it("差を返す", () => {
    expect(statDeltas({ stamina: 55, morale: 50, reputation: 60, mastery: 10 }, next)).toEqual({ stamina: 5, morale: 0, reputation: -8, mastery: 0 });
  });
});

describe("trustOf / trustDeltas", () => {
  const before = [
    { id: "a", trust: 70 },
    { id: "b", trust: 40 },
  ];

  it("trustOf は登場人物ごとの信頼を返す", () => {
    expect(trustOf(before)).toEqual({ a: 70, b: 40 });
  });

  it("前が無ければ null", () => {
    expect(trustDeltas(null, before)).toBeNull();
  });

  it("前のターンにいた人の差を返す。前にいなかった人は含めない", () => {
    const after = [
      { id: "a", trust: 68 },
      { id: "b", trust: 40 },
      { id: "c", trust: 50 },
    ];
    expect(trustDeltas(trustOf(before), after)).toEqual({ a: -2, b: 0 });
  });
});
