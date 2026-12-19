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

  it("検証を通った出力は ChoiceList を満たす", () => {
    const out = buildChoicesOutputSchema(state()).parse({ choices: [choice("c-1"), choice("c-2")] });
    expect(ChoiceList.safeParse(out.choices).success).toBe(true);
  });

  it("intent の無い選択肢・使えないIDの intent は受け付けない", () => {
    const schema = buildChoicesOutputSchema(state());
    expect(schema.safeParse({ choices: [choice("c-1"), { id: "c-2", label: "話す", kind: "persona_aligned" }] }).success).toBe(false);
    expect(schema.safeParse({ choices: [choice("c-1"), choice("c-2", intent({ targetCharacterId: "ghost" }))] }).success).toBe(false);
    expect(schema.safeParse({ choices: [choice("c-1"), choice("c-1")] }).success).toBe(false);
  });

  it("空白だけの文言、同じ文言で別の行動をする選択肢は受け付けない（プレイヤーが見分けられない）", () => {
    const schema = buildChoicesOutputSchema(state());
    expect(schema.safeParse({ choices: [choice("c-1"), choice("c-2", intent(), "　 ")] }).success).toBe(false);
    expect(schema.safeParse({ choices: [choice("c-1", intent(), "話す"), choice("c-2", intent({ approach: "bold" }), "話す ")] }).success).toBe(false);
    // 前後の空白は取り除いて使う
    expect(schema.parse({ choices: [choice("c-1", intent(), " 話す "), choice("c-2")] }).choices[0].label).toBe("話す");
  });

  it("対象の事実の無い「打ち明ける」の選択肢は受け付けない", () => {
    const schema = buildChoicesOutputSchema(state());
    expect(schema.safeParse({ choices: [choice("c-1"), choice("c-2", intent({ kind: "reveal", factId: null }))] }).success).toBe(false);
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
