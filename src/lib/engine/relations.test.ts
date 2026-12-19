import { describe, expect, it } from "vitest";
import type { InitialWorldOutput } from "@/contracts/ai";
import { samplePersona, sampleState } from "./fixtures";
import {
  INITIAL_STATS,
  buildInitialState,
  buildInitialWorld,
  charactersFromPeople,
  getCloseness,
  initialBonds,
  initialTrust,
} from "./relations";
import { WorldState, type RegisteredPerson } from "./schema";

const draft = (): InitialWorldOutput => ({
  protagonist: { occupation: "大学生", money: 50000, abilities: ["時間停止"], currentGoals: ["卒業する"] },
  characters: [
    {
      id: "npc-prof",
      name: "先生",
      role: "大学の先生",
      goals: [],
      knownFactIds: [],
      memories: [],
      relationship: { description: "授業の担当教員", recentChanges: [] },
    },
  ],
  facts: [{ id: "fact-premise", content: "時間を止められる", knownByProtagonist: true }],
  openingNarrative: "朝だった。",
  choices: [
    { id: "c-1", label: "いつも通り", kind: "persona_aligned", intent: { kind: "work", targetCharacterId: null, factId: null, approach: "normal", summary: "いつも通り" } },
    { id: "c-2", label: "試す", kind: "unexpected", intent: { kind: "use_ability", targetCharacterId: null, factId: null, approach: "bold", summary: "試す" } },
  ],
});
const input = () => ({ persona: samplePersona(), premise: "時間を止められる", rules: [{ id: "rule-1", description: "10秒まで" }], startDate: "2026-12-05T09:00:00+09:00" });

describe("charactersFromPeople", () => {
  it("呼び名と区分から人物を作り、registeredPersonId を持つ。90文字のIDでも人物のIDは100文字以内", () => {
    const long: RegisteredPerson = { id: "x".repeat(90), nickname: "ナガ", relation: "family", note: "" };
    const [taku, mina, longOne] = charactersFromPeople([...samplePersona().people, long]);
    expect(taku).toMatchObject({ name: "タク", registeredPersonId: "p-1" });
    expect(taku.role).toContain("友人");
    expect(taku.role).toContain("お調子者");
    expect(mina.role).toContain("同じ学校や職場");
    expect(longOne.id.length).toBeLessThanOrEqual(100);
    expect(longOne.registeredPersonId).toBe(long.id);
    expect(new Set([taku.id, mina.id, longOne.id]).size).toBe(3);
  });
});

describe("initialTrust", () => {
  it("恋人・家族・友人は、その他・AIが作った人物（null）より高い", () => {
    for (const close of ["partner", "family", "friend"] as const) {
      expect(initialTrust(close)).toBeGreaterThan(initialTrust("other"));
      expect(initialTrust(close)).toBeGreaterThan(initialTrust(null));
    }
  });
});

describe("initialBonds", () => {
  it("登録した人どうしの全組を作り、同じ区分の組は違う区分の組より親しい", () => {
    const people: RegisteredPerson[] = [
      { id: "a", nickname: "A", relation: "friend", note: "" },
      { id: "b", nickname: "B", relation: "friend", note: "" },
      { id: "c", nickname: "C", relation: "family", note: "" },
    ];
    const characters = charactersFromPeople(people);
    const bonds = initialBonds(characters, people);
    expect(bonds).toHaveLength(3);
    const closeness = (x: string, y: string) =>
      bonds.find((b) => b.characterIds.includes(`p-${x}`) && b.characterIds.includes(`p-${y}`))?.closeness ?? -1;
    expect(closeness("a", "b")).toBeGreaterThan(closeness("a", "c"));
    for (const b of bonds) expect(b.characterIds[0] < b.characterIds[1]).toBe(true);
  });
});

describe("buildInitialState", () => {
  it("登録した人が全員登場人物になり、数値は0〜100の整数、主人公の数値は INITIAL_STATS、pendingDecision は null", () => {
    const state = WorldState.parse(buildInitialState(draft(), input()));
    expect(state.characters.filter((c) => c.registeredPersonId !== null).map((c) => c.name)).toEqual(["タク", "ミナ"]);
    expect(state.characters.map((c) => c.name)).toContain("先生");
    expect(state.protagonist.stats).toEqual(INITIAL_STATS);
    expect(state.pendingDecision).toBeNull();
    expect(state.turn).toBe(0);
    expect(state.currentDate).toBe(input().startDate);
    expect(state.rules).toEqual(input().rules);
    for (const c of state.characters) expect(Number.isInteger(c.trust)).toBe(true);
    for (const b of state.bonds) expect(Number.isInteger(b.closeness)).toBe(true);
  });

  it("新しい世界線は premiseLastSeenTurn 0・abilityLastActivatedAt null で始まる（導入では発動したと記録しない）", () => {
    const state = buildInitialState(draft(), input());
    expect(state.premiseLastSeenTurn).toBe(0);
    expect(state.abilityLastActivatedAt).toBeNull();
  });

  it("身近な人が0人でも、AIの人物だけで状態を作れる", () => {
    const state = WorldState.parse(buildInitialState(draft(), { ...input(), persona: { ...samplePersona(), people: [] } }));
    expect(state.characters.map((c) => c.id)).toEqual(["npc-prof"]);
    expect(state.characters[0].registeredPersonId).toBeNull();
    expect(state.bonds).toEqual([]);
  });

  it("AIの人物のIDが登録した人のIDと重なったら、登録した人を残す", () => {
    const d = draft();
    d.characters.push({ ...d.characters[0], id: "p-p-1", name: "偽タク" });
    const state = buildInitialState(d, input());
    expect(state.characters.filter((c) => c.id === "p-p-1").map((c) => c.name)).toEqual(["タク"]);
  });

  it("AIの人物のIDが登録した人と重なったら、AIの人物を別のIDで残し、最初の選択肢の相手もそのIDに付け替える", () => {
    const d = draft();
    d.characters.push({ ...d.characters[0], id: "p-p-1", name: "偽タク" });
    d.choices[0] = { ...d.choices[0], intent: { ...d.choices[0].intent, kind: "talk", targetCharacterId: "p-p-1" } };
    const { state, choices } = buildInitialWorld(d, input());
    WorldState.parse(state);
    const fake = state.characters.find((c) => c.name === "偽タク");
    expect(fake).toBeDefined();
    expect(fake?.id).not.toBe("p-p-1");
    expect(fake?.registeredPersonId).toBeNull();
    expect(state.characters.find((c) => c.id === "p-p-1")?.name).toBe("タク");
    expect(choices[0].intent.targetCharacterId).toBe(fake?.id);
    expect(choices[1]).toEqual(d.choices[1]);
    expect(new Set(state.characters.map((c) => c.id)).size).toBe(state.characters.length);
  });

  it("buildInitialWorld は、重なりが無ければ選択肢を変えず、状態は buildInitialState と同じ", () => {
    const { state, choices } = buildInitialWorld(draft(), input());
    expect(choices).toEqual(draft().choices);
    expect(state).toEqual(buildInitialState(draft(), input()));
  });

  it("主人公の数値は呼び出しごとに別の値（INITIAL_STATS を書き換えない）", () => {
    const state = buildInitialState(draft(), input());
    state.protagonist.stats.stamina = 1;
    expect(INITIAL_STATS.stamina).toBe(50);
  });
});

describe("getCloseness", () => {
  it("組が無ければ40、IDの順番によらない", () => {
    const state = sampleState();
    state.bonds = [{ characterIds: ["npc-a", "npc-prof"], closeness: 70 }];
    expect(getCloseness(state, "npc-a", "npc-prof")).toBe(70);
    expect(getCloseness(state, "npc-prof", "npc-a")).toBe(70);
    expect(getCloseness(state, "npc-a", "ghost")).toBe(40);
  });
});
