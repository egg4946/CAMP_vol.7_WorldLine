import { describe, expect, it } from "vitest";
import { WorldState } from "@/lib/engine/schema";
import { NARRATION_SCENES } from "./narration-scenes";

describe("NARRATION_SCENES（描写の読み比べの固定の場面）", () => {
  it("5場面あり、IDは重ならない", () => {
    expect(NARRATION_SCENES).toHaveLength(5);
    expect(new Set(NARRATION_SCENES.map((s) => s.id)).size).toBe(5);
  });

  it("前後の状態はどれも WorldState のスキーマを通り、過去の出来事が2件以上ある", () => {
    for (const { id, input } of NARRATION_SCENES) {
      expect(WorldState.safeParse(input.before).success, id).toBe(true);
      expect(WorldState.safeParse(input.after).success, id).toBe(true);
      expect(input.before.eventHistory.length, id).toBeGreaterThanOrEqual(2);
    }
  });

  it("世界の出来事があれば、その場面（日時・主人公の有無）もある", () => {
    for (const { id, input } of NARRATION_SCENES) {
      expect(input.worldEventScene === null, id).toBe(input.worldEvent === null);
    }
  });

  it("成功・一部成功・失敗、主人公のいない出来事、決断のある出来事がそろう", () => {
    const levels = new Set(NARRATION_SCENES.map((s) => s.input.action.outcome.level));
    expect(levels).toEqual(new Set(["success", "partial", "failure"]));
    expect(NARRATION_SCENES.some((s) => s.input.worldEventScene?.withoutProtagonist)).toBe(true);
    const decision = NARRATION_SCENES.find((s) => s.input.worldEvent?.requiresPlayerDecision);
    expect(decision?.input.after.pendingDecision?.eventId).toBe(decision?.input.worldEvent?.id);
  });
});
