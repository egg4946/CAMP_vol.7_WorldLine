import { describe, expect, it } from "vitest";
import { turnResultOf } from "./turn-result";

const record = (over: Partial<{ id: string; turn: number; title: string; outcome: "success" | "partial" | "failure" | null; ruleViolation: true }>) => ({
  id: "ev",
  turn: 1,
  at: "2026-12-17T09:00:00+09:00",
  title: "出来事",
  summary: "要約",
  category: "protagonist" as const,
  causeEventIds: [],
  outcome: null,
  ...over,
});

describe("turnResultOf", () => {
  it("最初のターン（行動していない）は null", () => {
    expect(turnResultOf({ turn: 0, eventHistory: [] }, null)).toBeNull();
  });

  it("このターンの行動の成否と、選んだ選択肢の文を返す", () => {
    const state = { turn: 1, eventHistory: [record({ id: "action-t1", turn: 1, title: "一人で確かめる", outcome: "failure" })] };
    expect(turnResultOf(state, { type: "choice", choiceId: "c1", label: "まずは一人で、何が起きているのか確かめる" })).toEqual({
      action: "まずは一人で、何が起きているのか確かめる",
      outcome: "failure",
      events: [],
    });
  });

  it("自由入力なら、書いた文を行動として返す", () => {
    const state = { turn: 2, eventHistory: [record({ id: "action-t2", turn: 2, outcome: "success" })] };
    expect(turnResultOf(state, { type: "free_text", text: "駅前を歩く" })?.action).toBe("駅前を歩く");
  });

  it("前のターンの記録は使わず、このターンの世界の出来事の題を並べる", () => {
    const state = {
      turn: 2,
      eventHistory: [
        record({ id: "action-t1", turn: 1, outcome: "success" }),
        record({ id: "action-t2", turn: 2, outcome: "partial" }),
        record({ id: "ev-a", turn: 2, title: "タクから連絡が来る" }),
        record({ id: "ev-b", turn: 1, title: "前のターンの出来事" }),
      ],
    };
    expect(turnResultOf(state, { type: "free_text", text: "x" })).toEqual({ action: "x", outcome: "partial", events: ["タクから連絡が来る"] });
  });

  it("行動の記録が見つからなければ、成否は null（出来事だけ出す）", () => {
    const state = { turn: 3, eventHistory: [record({ id: "ev-c", turn: 3, title: "雨が続く" })] };
    expect(turnResultOf(state, { type: "free_text", text: "x" })).toEqual({ action: "x", outcome: null, events: ["雨が続く"] });
  });
});

describe("turnResultOf：ルール違反（設計書 2026-12-19 試遊2回目 11）", () => {
  it("このターンの行動がルール違反なら ruleViolation: true", () => {
    const state = { turn: 2, eventHistory: [record({ id: "action-t2", turn: 2, outcome: "failure", ruleViolation: true })] };
    expect(turnResultOf(state, { type: "free_text", text: "能力を2回使う" })?.ruleViolation).toBe(true);
  });
  it("ルール違反でなければ付けない（前のターンのルール違反も使わない）", () => {
    const state = {
      turn: 2,
      eventHistory: [record({ id: "action-t1", turn: 1, outcome: "failure", ruleViolation: true }), record({ id: "action-t2", turn: 2, outcome: "success" })],
    };
    expect(turnResultOf(state, { type: "free_text", text: "休む" })).not.toHaveProperty("ruleViolation");
  });
});
