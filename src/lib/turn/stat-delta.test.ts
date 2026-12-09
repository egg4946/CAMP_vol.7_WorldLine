import { describe, expect, it } from "vitest";
import { statDeltas } from "./stat-delta";

describe("statDeltas", () => {
  const next = { stamina: 60, morale: 50, reputation: 52, mastery: 10 };

  it("prev が null なら null", () => {
    expect(statDeltas(null, next)).toBeNull();
  });

  it("差を返す", () => {
    expect(statDeltas({ stamina: 55, morale: 50, reputation: 60, mastery: 10 }, next)).toEqual({ stamina: 5, morale: 0, reputation: -8, mastery: 0 });
  });
});
