import { describe, expect, it } from "vitest";
import { CLOTH_COLORS, HAIR_COLORS, SKIN_COLORS, spriteFor } from "./sprite";

describe("spriteFor", () => {
  it("同じIDなら同じ見た目、色は一覧の中から選ばれる", () => {
    const a = spriteFor("p-p-1");
    expect(spriteFor("p-p-1")).toEqual(a);
    expect(SKIN_COLORS).toContain(a.skin);
    expect(HAIR_COLORS).toContain(a.hair);
    expect(CLOTH_COLORS).toContain(a.cloth);
    expect([0, 1, 2, 3]).toContain(a.hairStyle);
  });

  it("10種類のIDで、見た目が全部同じにはならない", () => {
    const looks = Array.from({ length: 10 }, (_, i) => JSON.stringify(spriteFor(`npc-${i}`)));
    expect(new Set(looks).size).toBeGreaterThan(1);
  });
});
