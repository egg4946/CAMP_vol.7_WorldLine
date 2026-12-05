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
      schema.safeParse(output({ choices: [output().choices[0], { ...output().choices[1], intent: intent({ targetCharacterId }) }] })).success;
    expect(withTarget("p-p-2")).toBe(true);
    expect(withTarget("npc-5")).toBe(true);
    expect(withTarget(null)).toBe(true);
    expect(withTarget("ghost")).toBe(false);
  });

  it("身近な人が0人でも作れ、相手は npc 枠と null だけ", () => {
    const alone = buildInitialWorldSchema({ ...persona, people: [] });
    expect(alone.safeParse(output({ choices: [output().choices[0], { ...output().choices[0], id: "c2" }] })).success).toBe(true);
    expect(alone.safeParse(output()).success).toBe(false);
  });
});

describe("sanitizeInitialWorld", () => {
  it("同じIDの人物・事実の2回目以降を捨てる", () => {
    const o = output();
    const fixed = sanitizeInitialWorld(
      {
        ...o,
        characters: [...o.characters, { ...o.characters[0], name: "二人目" }],
        facts: [...o.facts, { ...o.facts[0], content: "二つ目" }],
      },
      persona,
    );
    expect(fixed.characters.map((c) => c.name)).toEqual(["先生"]);
    expect(fixed.facts.map((f) => f.content)).toEqual(["主人公は時間を止められる", "先生は何かを知っている"]);
  });

  it("knownFactIds から作られなかった事実を捨てる", () => {
    const o = output();
    const fixed = sanitizeInitialWorld({ ...o, characters: [{ ...o.characters[0], knownFactIds: ["fact-1", "fact-9"] }] }, persona);
    expect(fixed.characters[0].knownFactIds).toEqual(["fact-1"]);
  });

  it("作られなかった枠を指す相手は null、人に向けた行動で相手も事実も無くなれば kind は other", () => {
    const o = output();
    const fixed = sanitizeInitialWorld(
      {
        ...o,
        choices: [
          { ...o.choices[0], intent: intent({ targetCharacterId: "npc-3" }) },
          { ...o.choices[1], intent: intent({ kind: "use_ability", targetCharacterId: "npc-4" }) },
        ],
      },
      persona,
    );
    expect(fixed.choices[0].intent).toMatchObject({ kind: "other", targetCharacterId: null, factId: null });
    expect(fixed.choices[1].intent).toMatchObject({ kind: "use_ability", targetCharacterId: null });
  });

  it("作られていない事実・主人公が知らない事実を指す factId は null", () => {
    const o = output();
    const fixed = sanitizeInitialWorld(
      {
        ...o,
        choices: [
          { ...o.choices[0], intent: intent({ kind: "reveal", factId: "fact-2" }) },
          { ...o.choices[1], intent: intent({ kind: "reveal", targetCharacterId: "p-p-1", factId: "fact-7" }) },
        ],
      },
      persona,
    );
    expect(fixed.choices.map((c) => c.intent.factId)).toEqual([null, null]);
    // 相手は残っているので、行動の種類はそのまま
    expect(fixed.choices.map((c) => c.intent.kind)).toEqual(["reveal", "reveal"]);
  });

  it("直したあとの出力は InitialWorldOutput を通り、buildInitialWorld のあと全選択肢の intent が validateIntent に問題なし", () => {
    const o = output();
    const messy: InitialWorldResult = {
      ...o,
      characters: [...o.characters, { ...o.characters[0] }],
      choices: [
        { ...o.choices[0], intent: intent({ targetCharacterId: "npc-2", factId: "fact-2" }) },
        o.choices[1],
        { id: "c3", label: "ミナと話す", kind: "persona_aligned", intent: intent({ targetCharacterId: "p-p-2", factId: "fact-10" }) },
      ],
    };
    const fixed = InitialWorldOutput.parse(sanitizeInitialWorld(messy, persona));
    const { state, choices } = buildInitialWorld(fixed, setup);
    for (const c of choices) expect(validateIntent(c.intent, state), c.id).toEqual([]);
  });

  it("元の出力を変えない", () => {
    const o = output({ choices: [output().choices[0], { ...output().choices[1], intent: intent({ targetCharacterId: "npc-5" }) }] });
    const before = structuredClone(o);
    sanitizeInitialWorld(o, persona);
    expect(o).toEqual(before);
  });
});
