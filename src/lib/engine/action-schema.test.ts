import { describe, expect, it } from "vitest";
import { buildActionIntentSchema, buildChoicesOutputSchema, buildInterpretationSchema } from "./action-schema";
import { sampleState } from "./fixtures";
import { ActionInterpretation, ChoiceList, type ActionIntent } from "./schema";

function state() {
  const s = sampleState();
  s.facts.push({ id: "fact-secret", content: "先生は何かを知っている", knownByProtagonist: false });
  return s;
}
const intent = (overrides: Partial<ActionIntent> = {}): ActionIntent => ({
  kind: "talk",
  targetCharacterId: "npc-a",
  factId: null,
  approach: "normal",
  summary: "友人Aと話す",
  ...overrides,
});

describe("buildActionIntentSchema", () => {
  it("実在しない人物ID・主人公が知らない事実IDは受け付けない、null は受け付ける", () => {
    const schema = buildActionIntentSchema(state());
    expect(schema.safeParse(intent()).success).toBe(true);
    expect(schema.safeParse(intent({ targetCharacterId: null })).success).toBe(true);
    expect(schema.safeParse(intent({ targetCharacterId: "ghost" })).success).toBe(false);
    expect(schema.safeParse(intent({ kind: "reveal", factId: "fact-ability" })).success).toBe(true);
    expect(schema.safeParse(intent({ kind: "reveal", factId: "fact-secret" })).success).toBe(false);
  });

  it("打ち明ける（reveal）は、相手と対象の事実が両方そろっていないと受け付けない（作り直しに回す）", () => {
    const schema = buildActionIntentSchema(state());
    expect(schema.safeParse(intent({ kind: "reveal", factId: "fact-ability" })).success).toBe(true);
    expect(schema.safeParse(intent({ kind: "reveal", factId: null })).success).toBe(false);
    expect(schema.safeParse(intent({ kind: "reveal", targetCharacterId: null, factId: "fact-ability" })).success).toBe(false);
  });

  it("登場人物も知っている事実も無い状態でも作れて、null だけを受け付ける", () => {
    const s = sampleState();
    s.characters = [];
    s.facts = [];
    const schema = buildActionIntentSchema(s);
    expect(schema.safeParse(intent({ targetCharacterId: null })).success).toBe(true);
    expect(schema.safeParse(intent()).success).toBe(false);
  });
});

describe("buildChoicesOutputSchema", () => {
  const choice = (id: string, i: ActionIntent = intent(), label = `話す（${id}）`) => ({ id, label, kind: "persona_aligned", intent: i });
  /** 4件の選択肢（先頭から差し替える） */
  const four = (...first: ReturnType<typeof choice>[]) => [...first, ...["c-a", "c-b", "c-c", "c-d"].map((id) => choice(id))].slice(0, 4);
  const none = { abilityRule: "none" as const };
  const ability = (id: string) => choice(id, intent({ kind: "use_ability", targetCharacterId: null }), `能力を使う（${id}）`);

  it("検証を通った出力は ChoiceList を満たす", () => {
    const out = buildChoicesOutputSchema(state(), none).parse({ choices: four(), goals: [] });
    expect(ChoiceList.safeParse(out.choices).success).toBe(true);
  });

  it("intent の無い選択肢・使えないIDの intent は受け付けない", () => {
    const schema = buildChoicesOutputSchema(state(), none);
    expect(schema.safeParse({ choices: four({ id: "c-2", label: "話す", kind: "persona_aligned" } as ReturnType<typeof choice>), goals: [] }).success).toBe(false);
    expect(schema.safeParse({ choices: four(choice("c-2", intent({ targetCharacterId: "ghost" }))), goals: [] }).success).toBe(false);
    expect(schema.safeParse({ choices: four(choice("c-1"), choice("c-1")), goals: [] }).success).toBe(false);
  });

  it("空白だけの文言、同じ文言で別の行動をする選択肢は受け付けない（プレイヤーが見分けられない）", () => {
    const schema = buildChoicesOutputSchema(state(), none);
    expect(schema.safeParse({ choices: four(choice("c-2", intent(), "　 ")), goals: [] }).success).toBe(false);
    expect(schema.safeParse({ choices: four(choice("c-1", intent(), "話す"), choice("c-2", intent({ approach: "bold" }), "話す ")), goals: [] }).success).toBe(false);
    // 前後の空白は取り除いて使う
    expect(schema.parse({ choices: four(choice("c-1", intent(), " 話す ")), goals: [] }).choices[0].label).toBe("話す");
  });

  it("対象の事実の無い「打ち明ける」の選択肢は受け付けない", () => {
    const schema = buildChoicesOutputSchema(state(), none);
    expect(schema.safeParse({ choices: four(choice("c-2", intent({ kind: "reveal", factId: null }))), goals: [] }).success).toBe(false);
  });

  it("選択肢はちょうど4件（画面に残る有効な選択肢を4件にする。設計書 2026-12-19 試遊2回目）", () => {
    const schema = buildChoicesOutputSchema(state(), none);
    expect(schema.safeParse({ choices: four().slice(0, 3), goals: [] }).success).toBe(false);
    expect(schema.safeParse({ choices: [...four(), choice("c-e")], goals: [] }).success).toBe(false);
    expect(schema.safeParse({ choices: four(), goals: [] }).success).toBe(true);
  });

  it("相手が要る行動（talk・reveal・help・confront）に相手がいない選択肢は受け付けない", () => {
    const schema = buildChoicesOutputSchema(state(), none);
    for (const kind of ["talk", "help", "confront"] as const) {
      expect(schema.safeParse({ choices: four(choice("c-x", intent({ kind, targetCharacterId: null }))), goals: [] }).success, kind).toBe(false);
    }
    expect(schema.safeParse({ choices: four(choice("c-x", intent({ kind: "rest", targetCharacterId: null }))), goals: [] }).success).toBe(true);
  });

  it("use_ability の件数：require は1件ちょうど、optional は0〜1件、forbid は0件、none は問わない", () => {
    const zero = four();
    const one = four(ability("c-x"));
    const two = four(ability("c-x"), ability("c-y"));
    const ok = (rule: "require" | "optional" | "forbid" | "none", choices: ReturnType<typeof choice>[]) =>
      buildChoicesOutputSchema(state(), { abilityRule: rule }).safeParse({ choices, goals: [] }).success;
    expect([ok("require", zero), ok("require", one), ok("require", two)]).toEqual([false, true, false]);
    expect([ok("optional", zero), ok("optional", one), ok("optional", two)]).toEqual([true, true, false]);
    expect([ok("forbid", zero), ok("forbid", one)]).toEqual([true, false]);
    expect([ok("none", zero), ok("none", two)]).toEqual([true, true]);
  });

  it("goals は0〜3件・各40字以内", () => {
    const schema = buildChoicesOutputSchema(state(), none);
    expect(schema.safeParse({ choices: four(), goals: ["a", "b", "c"] }).success).toBe(true);
    expect(schema.safeParse({ choices: four(), goals: ["a", "b", "c", "d"] }).success).toBe(false);
    expect(schema.safeParse({ choices: four(), goals: ["あ".repeat(41)] }).success).toBe(false);
    expect(schema.safeParse({ choices: four() }).success).toBe(false);
  });
});

describe("buildInterpretationSchema", () => {
  it("{ intent, feasible } で、ActionInterpretation を満たす", () => {
    const out = buildInterpretationSchema(state()).parse({ intent: intent(), feasible: false });
    expect(ActionInterpretation.parse(out)).toEqual({ intent: intent(), feasible: false });
    expect(buildInterpretationSchema(state()).safeParse({ intent: intent({ targetCharacterId: "ghost" }), feasible: true }).success).toBe(false);
  });

  it("対象の事実の無い「打ち明ける」は受け付けない（成功しても相手に何も伝わらないため）", () => {
    const schema = buildInterpretationSchema(state());
    expect(schema.safeParse({ intent: intent({ kind: "reveal", factId: null }), feasible: true }).success).toBe(false);
  });
});
