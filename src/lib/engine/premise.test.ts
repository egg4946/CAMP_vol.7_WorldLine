import { describe, expect, it } from "vitest";
import { sampleState } from "./fixtures";
import {
  abilityChoiceRule,
  abilityStatusAt,
  isPremiseDue,
  markAbilityActivated,
  markPremiseSeen,
  PREMISE_MASTERY_GAIN,
  startAbilityRecordIfKnown,
} from "./premise";
import { WorldState } from "./schema";

/** 能力ありの状態（記録なし＝古い状態と同じ） */
function base(): WorldState {
  const s = sampleState();
  s.currentDate = "2026-12-19T09:00:00+09:00";
  s.pendingDecision = null;
  delete s.premiseLastSeenTurn;
  delete s.abilityLastActivatedAt;
  return s;
}

describe("abilityStatusAt（設計書 2026-12-19 試遊2回目 4）", () => {
  it("記録なしは unknown、null は available、同じ日は used、別の日は available", () => {
    expect(abilityStatusAt(base(), "2026-12-19T09:00:00+09:00")).toBe("unknown");
    expect(abilityStatusAt({ ...base(), abilityLastActivatedAt: null }, "2026-12-19T09:00:00+09:00")).toBe("available");
    const used = markAbilityActivated(base(), "2026-12-19T09:00:00+09:00");
    expect(used.abilityLastActivatedAt).toBe("2026-12-19T09:00:00+09:00");
    expect(abilityStatusAt(used, "2026-12-19T21:00:00+09:00")).toBe("used");
    expect(abilityStatusAt(used, "2026-12-20T09:00:00+09:00")).toBe("available");
  });
});

describe("abilityChoiceRule", () => {
  const decision = { eventId: "ev-1", question: "どうする？" };
  it("能力が無ければ none（決断待ちでも）", () => {
    const s = { ...base(), abilityLastActivatedAt: null, protagonist: { ...base().protagonist, abilities: [] } };
    expect(abilityChoiceRule(s)).toBe("none");
    expect(abilityChoiceRule({ ...s, pendingDecision: decision })).toBe("none");
  });
  it("今日まだ：決断待ちでなければ require、決断待ちなら optional", () => {
    const s = { ...base(), abilityLastActivatedAt: null };
    expect(abilityChoiceRule(s)).toBe("require");
    expect(abilityChoiceRule({ ...s, pendingDecision: decision })).toBe("optional");
  });
  it("今日もう発動・分からない：決断待ちでも forbid", () => {
    const used = markAbilityActivated(base(), base().currentDate);
    expect(abilityChoiceRule(used)).toBe("forbid");
    expect(abilityChoiceRule({ ...used, pendingDecision: decision })).toBe("forbid");
    expect(abilityChoiceRule(base())).toBe("forbid");
    expect(abilityChoiceRule({ ...base(), pendingDecision: decision })).toBe("forbid");
  });
});

describe("isPremiseDue・markPremiseSeen", () => {
  it("丸2ターン出ていなければ true、古い状態は 0 とみなす", () => {
    expect(isPremiseDue({ ...base(), turn: 2, premiseLastSeenTurn: 0 })).toBe(true);
    expect(isPremiseDue({ ...base(), turn: 1, premiseLastSeenTurn: 0 })).toBe(false);
    expect(isPremiseDue({ ...base(), turn: 2 })).toBe(true);
    expect(isPremiseDue(markPremiseSeen({ ...base(), turn: 2 }, 2))).toBe(false);
  });
  it("元の状態を変えない", () => {
    const s = base();
    markPremiseSeen(s, 3);
    markAbilityActivated(s, s.currentDate);
    expect(s.premiseLastSeenTurn).toBeUndefined();
    expect(s.abilityLastActivatedAt).toBeUndefined();
  });
  it("world_change を採用したときの習熟の伸びは +2", () => {
    expect(PREMISE_MASTERY_GAIN).toBe(2);
  });
});

describe("startAbilityRecordIfKnown（古い状態の記録を始める）", () => {
  const start = base();
  const nextDay = { ...base(), currentDate: "2026-12-20T09:00:00+09:00" };
  it("日をまたぎ、発動が無ければ null にする", () => {
    expect(startAbilityRecordIfKnown(start, nextDay, false).abilityLastActivatedAt).toBeNull();
  });
  it("同じ日なら分からないまま", () => {
    expect(startAbilityRecordIfKnown(start, { ...base(), currentDate: "2026-12-19T15:00:00+09:00" }, false).abilityLastActivatedAt).toBeUndefined();
  });
  it("発動があった・すでに記録がある なら、そのまま", () => {
    expect(startAbilityRecordIfKnown(start, nextDay, true).abilityLastActivatedAt).toBeUndefined();
    const recorded = { ...nextDay, abilityLastActivatedAt: "2026-12-19T09:00:00+09:00" };
    expect(startAbilityRecordIfKnown(start, recorded, false).abilityLastActivatedAt).toBe("2026-12-19T09:00:00+09:00");
  });
});

describe("古い状態", () => {
  it("新しい項目が無い状態も WorldState として読める", () => {
    expect(WorldState.safeParse(base()).success).toBe(true);
    expect(WorldState.safeParse({ ...base(), premiseLastSeenTurn: 1, abilityLastActivatedAt: null }).success).toBe(true);
  });
});
