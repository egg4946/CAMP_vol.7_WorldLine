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
    choices: [
      { id: "c1", label: "先生に話す", kind: "persona_aligned", intent: intent() },
      { id: "c2", label: "タクに打ち明ける", kind: "unexpected", intent: intent({ kind: "reveal", targetCharacterId: "p-p-1", factId: "fact-1", approach: "bold" }) },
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

  it("選択肢の相手は、身近な人の登場人物ID・npc 枠・null を受け付け、それ以外（ghost）は受け付けない", () => {
    const withTarget = (targetCharacterId: string | null) =>
      // 列挙の検査だけを見るため、使える選択肢を2件残したうえで3件目の相手を変える
      schema.safeParse(output({ choices: [...output().choices, { ...output().choices[1], id: "c3", label: "誰かに会う", intent: intent({ targetCharacterId }) }] })).success;
    expect(withTarget("p-p-2")).toBe(true);
    expect(withTarget("npc-5")).toBe(true);
    expect(withTarget(null)).toBe(true);
    expect(withTarget("ghost")).toBe(false);
  });

  it("身近な人が0人でも作れ、相手は npc 枠と null だけ", () => {
    const alone = buildInitialWorldSchema({ ...persona, people: [] });
    expect(alone.safeParse(output({ choices: [output().choices[0], { ...output().choices[0], id: "c2", label: "先生を食事に誘う", kind: "unexpected" }] })).success).toBe(true);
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

  it("参照が使える選択肢が2件未満なら受け付けない", () => {
    const o = output();
    const broken = { ...o.choices[1], id: "c3", intent: intent({ kind: "reveal", targetCharacterId: "p-p-1", factId: "fact-2" }) };
    expect(schema.safeParse({ ...o, choices: [o.choices[0], broken] }).success).toBe(false);
    expect(schema.safeParse({ ...o, choices: [o.choices[0], { ...o.choices[0], id: "c2", intent: intent({ targetCharacterId: "npc-4" }) }] }).success).toBe(false);
    expect(schema.safeParse({ ...o, choices: [...o.choices, broken] }).success).toBe(true);
  });
});

describe("buildInitialWorldSchema：選択肢の文言どおりに実行できるか", () => {
  const schema = buildInitialWorldSchema(persona);
  const o = output();
  const withThird = (third: Partial<(typeof o.choices)[number]>) => sanitizeInitialWorld({ ...o, choices: [...o.choices, { ...o.choices[1], id: "c3", ...third }] }, persona);

  it("打ち明ける選択肢は、相手と主人公が知っている事実の両方が要る（どちらかが null なら使えない）", () => {
    expect(withThird({ intent: intent({ kind: "reveal", targetCharacterId: "p-p-1", factId: null }) }).choices.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(withThird({ intent: intent({ kind: "reveal", targetCharacterId: null, factId: "fact-1" }) }).choices.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(withThird({ intent: intent({ kind: "reveal", targetCharacterId: "p-p-2", factId: "fact-1" }) }).choices.map((c) => c.id)).toEqual(["c1", "c2", "c3"]);
  });

  it("話す・助ける・対立するは、相手が要る", () => {
    for (const kind of ["talk", "help", "confront"] as const) {
      expect(withThird({ intent: intent({ kind, targetCharacterId: null }) }).choices.map((c) => c.id), kind).toEqual(["c1", "c2"]);
    }
    for (const kind of ["use_ability", "work", "rest", "other"] as const) {
      expect(withThird({ intent: intent({ kind, targetCharacterId: null }) }).choices.map((c) => c.id), kind).toEqual(["c1", "c2", "c3"]);
    }
  });

  it("使える選択肢に「自分らしい」と「意外」の両方が無ければ受け付けない（作り直しに回す）", () => {
    const broken = { ...o.choices[1], intent: intent({ kind: "reveal", targetCharacterId: "p-p-1", factId: null }) };
    const third = { id: "c3", label: "課題を進める", kind: "persona_aligned" as const, intent: intent({ kind: "work", targetCharacterId: null }) };
    expect(schema.safeParse({ ...o, choices: [o.choices[0], broken, third] }).success).toBe(false);
    expect(schema.safeParse({ ...o, choices: [o.choices[0], o.choices[1], third] }).success).toBe(true);
  });
});

describe("buildInitialWorldSchema：初期画面に出す文字列", () => {
  const schema = buildInitialWorldSchema(persona);
  const o = output();

  it("空白だけの導入文・選択肢の文言・行動の要約・人物の名前と役割は受け付けない", () => {
    expect(schema.safeParse({ ...o, openingNarrative: "　" }).success).toBe(false);
    expect(schema.safeParse({ ...o, choices: [{ ...o.choices[0], label: " " }, o.choices[1]] }).success).toBe(false);
    expect(schema.safeParse({ ...o, choices: [{ ...o.choices[0], intent: intent({ summary: " " }) }, o.choices[1]] }).success).toBe(false);
    expect(schema.safeParse({ ...o, characters: [{ ...o.characters[0], name: "　" }] }).success).toBe(false);
    expect(schema.safeParse({ ...o, characters: [{ ...o.characters[0], role: " " }] }).success).toBe(false);
  });

  it("前後の空白は取り除く", () => {
    const parsed = schema.parse({ ...o, openingNarrative: " 朝だった。 ", choices: [{ ...o.choices[0], label: " 先生に話す " }, o.choices[1]] });
    expect(parsed.openingNarrative).toBe("朝だった。");
    expect(parsed.choices[0].label).toBe("先生に話す");
  });

  it("実行できる選択肢の文言が重複していれば受け付けない（プレイヤーは行動の形を見られず、区別できないため）", () => {
    const twin = { ...o.choices[0], id: "c3", label: " 先生に話す", intent: intent({ targetCharacterId: "p-p-2" }) };
    expect(schema.safeParse({ ...o, choices: [...o.choices, twin] }).success).toBe(false);
    // 参照切れで捨てられる選択肢は、重複を数えない
    const dropped = { ...twin, intent: intent({ targetCharacterId: "npc-4" }) };
    expect(schema.safeParse({ ...o, choices: [...o.choices, dropped] }).success).toBe(true);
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
          { id: "c3", label: "誰かに話す", kind: "persona_aligned", intent: intent({ targetCharacterId: "npc-3" }) },
          { id: "c4", label: "タクに秘密を明かす", kind: "unexpected", intent: intent({ kind: "reveal", targetCharacterId: "p-p-1", factId: "fact-2" }) },
          { id: "c5", label: "ミナに話す", kind: "unexpected", intent: intent({ kind: "reveal", targetCharacterId: "p-p-2", factId: "fact-7" }) },
        ],
      },
      persona,
    );
    expect(fixed.choices.map((c) => c.id)).toEqual(["c1", "c2"]);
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
    const o = output({ choices: [...output().choices, { ...output().choices[1], id: "c3", intent: intent({ targetCharacterId: "npc-5" }) }] });
    const before = structuredClone(o);
    sanitizeInitialWorld(o, persona);
    expect(o).toEqual(before);
  });
});

