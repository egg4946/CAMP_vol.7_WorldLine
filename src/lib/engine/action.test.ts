import { describe, expect, it } from "vitest";
import { actionCategory, applyAction, failureStreak, resolveAction, successChance, validateIntent } from "./action";
import { sampleState } from "./fixtures";
import { ActionOutcome, WorldState, type ActionApproach, type ActionIntent, type OutcomeLevel } from "./schema";
import { seededRng } from "./scoring";

const intent = (overrides: Partial<ActionIntent> = {}): ActionIntent => ({
  kind: "talk",
  targetCharacterId: "npc-a",
  factId: null,
  approach: "normal",
  summary: "友人Aと話す",
  ...overrides,
});

describe("validateIntent", () => {
  it("実在しない相手は UNKNOWN_CHARACTER、主人公が知らない事実は FACT_UNKNOWN_TO_PROTAGONIST、どちらも null なら問題なし", () => {
    const state = sampleState();
    state.facts.push({ id: "fact-secret", content: "先生は何かを知っている", knownByProtagonist: false });
    const codes = (i: ActionIntent) => validateIntent(i, state).map((x) => x.code);
    expect(codes(intent({ targetCharacterId: "ghost" }))).toEqual(["UNKNOWN_CHARACTER"]);
    expect(codes(intent({ kind: "reveal", factId: "fact-secret" }))).toEqual(["FACT_UNKNOWN_TO_PROTAGONIST"]);
    expect(codes(intent({ kind: "reveal", factId: "fact-none" }))).toEqual(["UNKNOWN_FACT"]);
    expect(codes(intent({ targetCharacterId: null, factId: null }))).toEqual([]);
    expect(codes(intent({ kind: "reveal", factId: "fact-ability" }))).toEqual([]);
  });
});

describe("actionCategory", () => {
  it("人との行動は relationship、能力・その他は protagonist、働く・休むは daily", () => {
    for (const k of ["talk", "reveal", "help", "confront"] as const) expect(actionCategory(k)).toBe("relationship");
    for (const k of ["use_ability", "other"] as const) expect(actionCategory(k)).toBe("protagonist");
    for (const k of ["work", "rest"] as const) expect(actionCategory(k)).toBe("daily");
  });
});

/** 履歴を、行動の結果（null は世界の出来事）の並びにした状態 */
function withHistory(outcomes: (OutcomeLevel | null)[]): WorldState {
  const s = sampleState();
  s.eventHistory = outcomes.map((outcome, i) => ({
    id: outcome === null ? `ev-${i}` : `action-t${i + 1}`,
    turn: i + 1,
    at: s.currentDate,
    title: "記録",
    summary: "記録",
    category: outcome === null ? "daily" : "protagonist",
    causeEventIds: [],
    outcome,
  }));
  return s;
}

describe("failureStreak（失敗の連続。設計書 2026-12-19 試遊の修正 3）", () => {
  it("直近の行動の失敗を数え、世界の出来事は飛ばす", () => {
    expect(failureStreak(withHistory(["success", "failure", "failure"]))).toBe(2);
    expect(failureStreak(withHistory(["success", "failure", null, "failure", null]))).toBe(2);
  });

  it("成功・一部成功で途切れる", () => {
    expect(failureStreak(withHistory(["failure", "partial", "failure"]))).toBe(1);
    expect(failureStreak(withHistory(["failure", "success", "failure"]))).toBe(1);
    expect(failureStreak(withHistory(["failure", "failure", "success"]))).toBe(0);
    expect(failureStreak(withHistory([]))).toBe(0);
  });

  it("最大3件", () => {
    expect(failureStreak(withHistory(["failure", "failure", "failure", "failure", "failure"]))).toBe(3);
  });
});

describe("successChance", () => {
  it("効く数値が高いほど上がる", () => {
    const low = sampleState();
    low.protagonist.stats.morale = 20;
    const high = sampleState();
    high.protagonist.stats.morale = 80;
    expect(successChance(intent(), high)).toBeGreaterThan(successChance(intent(), low));
  });

  it("相手の信頼が高いほど上がる", () => {
    const low = sampleState();
    low.characters[0].trust = 20;
    const high = sampleState();
    high.characters[0].trust = 90;
    expect(successChance(intent(), high)).toBeGreaterThan(successChance(intent(), low));
  });

  it("慎重 > ふつう > 大胆", () => {
    const s = sampleState();
    const c = (approach: ActionApproach) => successChance(intent({ approach }), s);
    expect(c("careful")).toBeGreaterThan(c("normal"));
    expect(c("normal")).toBeGreaterThan(c("bold"));
  });

  it("失敗が続いた回数1回につき +0.15（気力50・ふつう・相手なしで 0.5 → 2回で 0.8）", () => {
    const solo = intent({ targetCharacterId: null });
    const at50 = (s: WorldState) => {
      s.protagonist.stats.morale = 50;
      return s;
    };
    expect(successChance(solo, at50(withHistory([])))).toBe(0.5);
    expect(successChance(solo, at50(withHistory(["failure", "failure"])))).toBe(0.8);
  });

  it("失敗の補正があっても上限は 0.95", () => {
    const s = withHistory(["failure", "failure", "failure"]);
    s.protagonist.stats.morale = 100;
    expect(successChance(intent({ targetCharacterId: null, approach: "careful" }), s)).toBe(0.95);
  });

  it("rest 以外は、数値0/100・信頼0/100・3つのやり方の全組み合わせで 0.05〜0.95。rest は 1", () => {
    for (const kind of ["talk", "reveal", "help", "confront", "use_ability", "work", "other"] as const) {
      for (const value of [0, 100]) {
        for (const trust of [0, 100]) {
          for (const approach of ["careful", "normal", "bold"] as const) {
            const s = sampleState();
            s.protagonist.stats = { stamina: value, morale: value, reputation: value, mastery: value };
            s.characters[0].trust = trust;
            const chance = successChance(intent({ kind, approach }), s);
            expect(chance).toBeGreaterThanOrEqual(0.05);
            expect(chance).toBeLessThanOrEqual(0.95);
          }
        }
      }
    }
    expect(successChance(intent({ kind: "rest", targetCharacterId: null }), sampleState())).toBe(1);
  });
});

describe("resolveAction", () => {
  it("feasible=false なら必ず failure。省略（選択肢から選んだ行動）なら抽選する", () => {
    const s = sampleState();
    for (let seed = 0; seed < 50; seed++) {
      expect(resolveAction(intent(), s, seededRng(seed), { feasible: false }).level).toBe("failure");
    }
    const levels = new Set(Array.from({ length: 50 }, (_, seed) => resolveAction(intent(), s, seededRng(seed)).level));
    expect(levels.has("success")).toBe(true);
  });

  it("feasible=false（世界のルール上できない行動）には、実行できた前提の効果（休んだ回復・能力の習熟・体力の消耗・相手との関係）を付けない", () => {
    const s = sampleState();
    for (const kind of ["rest", "use_ability", "work", "help", "talk", "reveal"] as const) {
      const out = resolveAction(intent({ kind, factId: kind === "reveal" ? "fact-ability" : null }), s, () => 0, { feasible: false });
      expect(out.level).toBe("failure");
      expect(out.effects, kind).toEqual([{ type: "change_stat", stat: "morale", delta: -4 }]);
    }
  });

  it("同じシードなら同じ結果。1000回抽選した成功の割合が successChance と ±0.05 以内", () => {
    const s = sampleState();
    expect(resolveAction(intent(), s, seededRng(7))).toEqual(resolveAction(intent(), s, seededRng(7)));
    const rng = seededRng(42);
    let success = 0;
    for (let i = 0; i < 1000; i++) if (resolveAction(intent(), s, rng).level === "success") success++;
    expect(Math.abs(success / 1000 - successChance(intent(), s))).toBeLessThanOrEqual(0.05);
  });

  it("結果は ActionOutcome の形で、chance は successChance と同じ", () => {
    const s = sampleState();
    const outcome = ActionOutcome.parse(resolveAction(intent(), s, seededRng(1)));
    expect(outcome.chance).toBe(successChance(intent(), s));
  });

  it("reveal が成功し factId があれば、相手への reveal_fact を含む。失敗なら含まない", () => {
    const s = sampleState();
    const reveal = intent({ kind: "reveal", factId: "fact-ability" });
    const always = () => 0;
    const never = () => 0.999;
    expect(resolveAction(reveal, s, always).effects).toContainEqual({ type: "reveal_fact", factId: "fact-ability", characterIds: ["npc-a"] });
    expect(resolveAction(reveal, s, never).effects.some((e) => e.type === "reveal_fact")).toBe(false);
  });

  it("成功は相手の信頼を上げ、失敗は下げる", () => {
    const s = sampleState();
    const trustDelta = (rng: () => number) =>
      resolveAction(intent(), s, rng).effects.flatMap((e) => (e.type === "change_trust" && e.characterId === "npc-a" ? [e.delta] : [])).reduce((a, b) => a + b, 0);
    expect(trustDelta(() => 0)).toBeGreaterThan(0);
    expect(trustDelta(() => 0.999)).toBeLessThan(0);
  });

  it("結果の効果に add_fact・open_thread を含まない", () => {
    const s = sampleState();
    for (const kind of ["talk", "reveal", "help", "confront", "use_ability", "work", "rest", "other"] as const) {
      for (const r of [0, 0.5, 0.999]) {
        const effects = resolveAction(intent({ kind, factId: kind === "reveal" ? "fact-ability" : null }), s, () => r).effects;
        expect(effects.some((e) => e.type === "add_fact" || e.type === "open_thread")).toBe(false);
      }
    }
  });
});

describe("applyAction", () => {
  it("ルール違反の行動の記録には ruleViolation が付き、ふつうの行動には付かない（設計書 2026-12-19 試遊2回目 11）", () => {
    const s = sampleState();
    const i = intent({ kind: "use_ability" });
    const outcome = resolveAction(i, s, () => 0, { feasible: false });
    expect(applyAction(s, i, outcome, s.currentDate, { ruleViolation: true }).state.eventHistory.at(-1)?.ruleViolation).toBe(true);
    expect(applyAction(s, i, outcome, s.currentDate).state.eventHistory.at(-1)).not.toHaveProperty("ruleViolation");
  });

  it("履歴に action-t3 を足し、outcome を持ち、カテゴリは actionCategory、ターンと日付は変えない", () => {
    const s = sampleState();
    const i = intent({ kind: "help" });
    const outcome = resolveAction(i, s, () => 0);
    const { state, eventId } = applyAction(s, i, outcome, "2026-12-05T12:00:00+09:00");
    expect(eventId).toBe("action-t3");
    const record = state.eventHistory.at(-1);
    expect(record).toMatchObject({ id: "action-t3", turn: 3, outcome: "success", category: "relationship", title: "友人Aと話す", at: "2026-12-05T12:00:00+09:00" });
    expect(state.turn).toBe(s.turn);
    expect(state.currentDate).toBe(s.currentDate);
    expect(() => WorldState.parse(state)).not.toThrow();
  });

  it("結果の効果を適用する（成功した会話で相手の信頼が上がる）", () => {
    const s = sampleState();
    const outcome = resolveAction(intent(), s, () => 0);
    const { state } = applyAction(s, intent(), outcome, s.currentDate);
    expect(state.characters[0].trust).toBeGreaterThan(s.characters[0].trust);
  });

  it("causeEventIds を渡すと、行動の記録の原因になる", () => {
    const s = sampleState();
    const { state } = applyAction(s, intent(), resolveAction(intent(), s, () => 0), s.currentDate, { causeEventIds: ["ev-2"] });
    expect(state.eventHistory.at(-1)?.causeEventIds).toEqual(["ev-2"]);
  });
});
