import { describe, expect, it } from "vitest";
import { InitialWorldOutput } from "@/contracts/ai";
import { validateIntent } from "./action";
import { samplePersona } from "./fixtures";
import { buildInitialWorldSchema, sanitizeInitialWorld, type InitialWorldResult } from "./initial-world-schema";
import { buildInitialWorld } from "./relations";
import type { ActionIntent } from "./schema";

const persona = samplePersona();
const setup = { persona, premise: "時間を止められる", rules: [{ id: "r1", description: "10秒まで" }], startDate: "2026-12-05T09:00:00+09:00" };

const intent = (overrides: Partial<ActionIntent> = {}): ActionIntent => ({
  kind: "talk",
  targetCharacterId: "npc-1",
  factId: null,
  approach: "normal",
  summary: "話す",
  ...overrides,
});

function output(overrides: Partial<InitialWorldResult> = {}): InitialWorldResult {
  return {
    protagonist: { occupation: "大学生", money: null, abilities: ["時間停止"], currentGoals: [] },
    characters: [
      {
        id: "npc-1",
        name: "先生",
        role: "大学の先生",
        goals: [],
        knownFactIds: ["fact-1"],
        memories: [],
        relationship: { description: "担当教員", recentChanges: [] },
      },
    ],
    facts: [
      { id: "fact-1", content: "主人公は時間を止められる", knownByProtagonist: true },
      { id: "fact-2", content: "先生は何かを知っている", knownByProtagonist: false },
    ],
    openingNarrative: "朝だった。",
    // 最初の選択肢はちょうど4件で、すべて使える（設計書 2026-12-19 試遊2回目）
    choices: [
      { id: "c1", label: "先生に話す", kind: "persona_aligned", intent: intent() },
      { id: "c2", label: "タクに打ち明ける", kind: "unexpected", intent: intent({ kind: "reveal", targetCharacterId: "p-p-1", factId: "fact-1", approach: "bold" }) },
      { id: "c3", label: "課題を進める", kind: "persona_aligned", intent: intent({ kind: "work", targetCharacterId: null }) },
      { id: "c4", label: "部屋で休む", kind: "persona_aligned", intent: intent({ kind: "rest", targetCharacterId: null }) },
    ],
    ...overrides,
  };
}

describe("buildInitialWorldSchema", () => {
  const schema = buildInitialWorldSchema(persona);

  it("枠以外の人物ID（p-p-1・npc-6）・事実ID（fact-11）は受け付けない", () => {
    expect(schema.safeParse(output()).success).toBe(true);
    for (const id of ["p-p-1", "npc-6"]) {
      expect(schema.safeParse(output({ characters: [{ ...output().characters[0], id }] })).success, id).toBe(false);
    }
    expect(schema.safeParse(output({ facts: [{ id: "fact-11", content: "x", knownByProtagonist: true }] })).success).toBe(false);
    expect(schema.safeParse(output({ characters: [{ ...output().characters[0], knownFactIds: ["fact-11"] }] })).success).toBe(false);
  });

  it("選択肢の相手は、身近な人の登場人物ID・作った人物を受け付け、作られていない枠（npc-5）・それ以外（ghost）は受け付けない", () => {
    const withTarget = (targetCharacterId: string | null, kind: ActionIntent["kind"] = "talk") =>
      // 4件目の相手だけを変える（4件すべてが使えないと受け付けない）
      schema.safeParse(output({ choices: [...output().choices.slice(0, 3), { ...output().choices[1], id: "c4", label: "誰かに会う", intent: intent({ kind, targetCharacterId }) }] })).success;
    expect(withTarget("p-p-2")).toBe(true);
    expect(withTarget("npc-1")).toBe(true);
    expect(withTarget("npc-5")).toBe(false);
    expect(withTarget(null, "other")).toBe(true);
    expect(withTarget("ghost")).toBe(false);
  });

  it("身近な人が0人でも作れ、相手は npc 枠と null だけ", () => {
    const alone = buildInitialWorldSchema({ ...persona, people: [] });
    const choices = output().choices;
    expect(alone.safeParse(output({ choices: [choices[0], { ...choices[0], id: "c2", label: "先生を食事に誘う", kind: "unexpected" }, choices[2], choices[3]] })).success).toBe(true);
    expect(alone.safeParse(output()).success).toBe(false);
  });
});

describe("buildInitialWorldSchema：作り直しに回す出力（生成時の検証）", () => {
  const schema = buildInitialWorldSchema(persona);

  it("同じIDの人物・事実が2回あれば受け付けない（どちらを指すか分からず、選択肢の相手がすり替わるため）", () => {
    const o = output();
    expect(schema.safeParse({ ...o, characters: [...o.characters, { ...o.characters[0], name: "友人" }] }).success).toBe(false);
    expect(schema.safeParse({ ...o, facts: [...o.facts, { ...o.facts[0], content: "別の事実" }] }).success).toBe(false);
  });

  it("選択肢はちょうど4件で、4件すべてが参照の使える選択肢でないと受け付けない（画面に残る選択肢を4件にする。設計書 2026-12-19 試遊2回目）", () => {
    const o = output();
    const broken = { ...o.choices[1], id: "c5", intent: intent({ kind: "reveal", targetCharacterId: "p-p-1", factId: "fact-2" }) };
    expect(schema.safeParse(o).success).toBe(true);
    expect(schema.safeParse({ ...o, choices: [...o.choices.slice(0, 3), broken] }).success).toBe(false);
    expect(schema.safeParse({ ...o, choices: [...o.choices.slice(0, 3), { ...o.choices[0], id: "c5", intent: intent({ targetCharacterId: "npc-4" }) }] }).success).toBe(false);
    expect(schema.safeParse({ ...o, choices: o.choices.slice(0, 3) }).success).toBe(false);
    expect(schema.safeParse({ ...o, choices: [...o.choices, broken] }).success).toBe(false);
  });

  it("最初の選択肢では能力を発動させない（use_ability を含む出力は受け付けない。能力に関わる案は発動しない形にする）", () => {
    const o = output();
    const ability = { id: "c5", label: "時間を止めてみる", kind: "unexpected" as const, intent: intent({ kind: "use_ability", targetCharacterId: null }) };
    expect(schema.safeParse({ ...o, choices: [...o.choices.slice(0, 3), ability] }).success).toBe(false);
  });
});

describe("buildInitialWorldSchema：選択肢の文言どおりに実行できるか", () => {
  const schema = buildInitialWorldSchema(persona);
  const o = output();
  const withFifth = (fifth: Partial<(typeof o.choices)[number]>) => sanitizeInitialWorld({ ...o, choices: [...o.choices, { ...o.choices[1], id: "c5", ...fifth }] }, persona);
  const four = ["c1", "c2", "c3", "c4"];

  it("打ち明ける選択肢は、相手と主人公が知っている事実の両方が要る（どちらかが null なら使えない）", () => {
    expect(withFifth({ intent: intent({ kind: "reveal", targetCharacterId: "p-p-1", factId: null }) }).choices.map((c) => c.id)).toEqual(four);
    expect(withFifth({ intent: intent({ kind: "reveal", targetCharacterId: null, factId: "fact-1" }) }).choices.map((c) => c.id)).toEqual(four);
    expect(withFifth({ intent: intent({ kind: "reveal", targetCharacterId: "p-p-2", factId: "fact-1" }) }).choices.map((c) => c.id)).toEqual([...four, "c5"]);
  });

  it("話す・助ける・対立するは、相手が要る", () => {
    for (const kind of ["talk", "help", "confront"] as const) {
      expect(withFifth({ intent: intent({ kind, targetCharacterId: null }) }).choices.map((c) => c.id), kind).toEqual(four);
    }
    for (const kind of ["use_ability", "work", "rest", "other"] as const) {
      expect(withFifth({ intent: intent({ kind, targetCharacterId: null }) }).choices.map((c) => c.id), kind).toEqual([...four, "c5"]);
    }
  });

  it("使える選択肢に「自分らしい」と「意外」の両方が無ければ受け付けない（作り直しに回す）", () => {
    const calm = { ...o.choices[1], kind: "persona_aligned" as const };
    expect(schema.safeParse({ ...o, choices: [o.choices[0], calm, o.choices[2], o.choices[3]] }).success).toBe(false);
    expect(schema.safeParse(o).success).toBe(true);
  });
});

describe("buildInitialWorldSchema：初期画面に出す文字列", () => {
  const schema = buildInitialWorldSchema(persona);
  const o = output();

  it("空白だけの導入文・選択肢の文言・行動の要約・人物の名前と役割は受け付けない", () => {
    expect(schema.safeParse({ ...o, openingNarrative: "　" }).success).toBe(false);
    expect(schema.safeParse({ ...o, choices: [{ ...o.choices[0], label: " " }, ...o.choices.slice(1)] }).success).toBe(false);
    expect(schema.safeParse({ ...o, choices: [{ ...o.choices[0], intent: intent({ summary: " " }) }, ...o.choices.slice(1)] }).success).toBe(false);
    expect(schema.safeParse({ ...o, characters: [{ ...o.characters[0], name: "　" }] }).success).toBe(false);
    expect(schema.safeParse({ ...o, characters: [{ ...o.characters[0], role: " " }] }).success).toBe(false);
  });

  it("前後の空白は取り除く", () => {
    const parsed = schema.parse({ ...o, openingNarrative: " 朝だった。 ", choices: [{ ...o.choices[0], label: " 先生に話す " }, ...o.choices.slice(1)] });
    expect(parsed.openingNarrative).toBe("朝だった。");
    expect(parsed.choices[0].label).toBe("先生に話す");
  });

  it("実行できる選択肢の文言が重複していれば受け付けない（プレイヤーは行動の形を見られず、区別できないため）", () => {
    const twin = { ...o.choices[0], id: "c5", label: " 先生に話す", intent: intent({ targetCharacterId: "p-p-2" }) };
    expect(schema.safeParse({ ...o, choices: [...o.choices.slice(0, 3), twin] }).success).toBe(false);
  });
});

describe("sanitizeInitialWorld", () => {
  it("knownFactIds から作られなかった事実を捨てる", () => {
    const o = output();
    const fixed = sanitizeInitialWorld({ ...o, characters: [{ ...o.characters[0], knownFactIds: ["fact-1", "fact-9"] }] }, persona);
    expect(fixed.characters[0].knownFactIds).toEqual(["fact-1"]);
  });

  it("参照が使えない選択肢（作られなかった枠・作られていない事実・主人公が知らない事実）は、文言ごと捨てる（表示と行動をずらさない）", () => {
    const o = output();
    const fixed = sanitizeInitialWorld(
      {
        ...o,
        choices: [
          ...o.choices,
          { id: "c5", label: "誰かに話す", kind: "persona_aligned", intent: intent({ targetCharacterId: "npc-3" }) },
          { id: "c6", label: "タクに秘密を明かす", kind: "unexpected", intent: intent({ kind: "reveal", targetCharacterId: "p-p-1", factId: "fact-2" }) },
          { id: "c7", label: "ミナに話す", kind: "unexpected", intent: intent({ kind: "reveal", targetCharacterId: "p-p-2", factId: "fact-7" }) },
        ],
      },
      persona,
    );
    expect(fixed.choices.map((c) => c.id)).toEqual(["c1", "c2", "c3", "c4"]);
    expect(fixed.choices).toEqual(o.choices);
  });

  it("直したあとの出力は InitialWorldOutput を通り、buildInitialWorld のあと全選択肢の intent が validateIntent に問題なし", () => {
    const o = output();
    const messy: InitialWorldResult = {
      ...o,
      choices: [
        { ...o.choices[0], intent: intent({ targetCharacterId: "npc-2", factId: "fact-2" }) },
        o.choices[1],
        { id: "c3", label: "ミナと話す", kind: "persona_aligned", intent: intent({ targetCharacterId: "p-p-2" }) },
      ],
    };
    const fixed = InitialWorldOutput.parse(sanitizeInitialWorld(messy, persona));
    expect(fixed.choices.map((c) => c.id)).toEqual(["c2", "c3"]);
    const { state, choices } = buildInitialWorld(fixed, setup);
    for (const c of choices) expect(validateIntent(c.intent, state), c.id).toEqual([]);
  });

  it("元の出力を変えない", () => {
    const o = output({ choices: [...output().choices, { ...output().choices[1], id: "c5", intent: intent({ targetCharacterId: "npc-5" }) }] });
    const before = structuredClone(o);
    sanitizeInitialWorld(o, persona);
    expect(o).toEqual(before);
  });
});

