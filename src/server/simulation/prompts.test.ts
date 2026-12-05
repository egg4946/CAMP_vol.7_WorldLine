import { describe, expect, it } from "vitest";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { charactersFromPeople } from "@/lib/engine/relations";
import type { EventCandidate, WorldState } from "@/lib/engine/schema";
import type { WorldEventSeed } from "@/lib/engine/world-events";
import type { NarrateTurnInput } from "@/server/ai/port";
import { buildChoicesPrompt, buildInterpretActionPrompt, buildNarrationPrompt, buildWorldEventPrompt } from "./prompts";

const seed: WorldEventSeed = { category: "relationship", characterIds: ["npc-a"], threadId: "th-1", causeEventIds: ["action-t3"], withoutProtagonist: false };
const action = { intent: { kind: "talk" as const, targetCharacterId: "npc-a", factId: null, approach: "normal" as const, summary: "友人Aと話す" }, level: "success" as const, eventId: "action-t3" };

function worldEvent(overrides: Partial<EventCandidate> = {}): EventCandidate {
  return {
    id: "ev-3",
    title: "友人Aの相談",
    description: "友人Aが課題のことで相談してきた",
    category: "relationship",
    causeEventIds: [],
    relatedPersonaFactIds: [],
    involvedCharacterIds: ["npc-a"],
    requiredKnowledge: [],
    effects: [],
    requiresPlayerDecision: false,
    decisionQuestion: null,
    ...overrides,
  };
}

function narration(overrides: Partial<NarrateTurnInput> = {}): NarrateTurnInput {
  const before = sampleState();
  const after = sampleState();
  after.protagonist.stats.morale = 60;
  return {
    persona: samplePersona(),
    before,
    after,
    action: { intent: action.intent, outcome: { level: "success", chance: 0.6, effects: [] } },
    worldEvent: null,
    elapsedDays: 7,
    choiceTaken: { type: "choice", choiceId: "c-1", label: "友人Aと話す" },
    respondedDecision: null,
    ...overrides,
  };
}

const prompts = (state: WorldState = sampleState()) => ({
  interpret: buildInterpretActionPrompt(state, "友人Aに話しかける"),
  worldEvent: buildWorldEventPrompt({ state, persona: samplePersona(), seed, at: state.currentDate, action }),
  narration: buildNarrationPrompt(narration({ before: state, after: state })),
  choices: buildChoicesPrompt({ state, persona: samplePersona(), narrative: "物語" }),
});

/** user の中のJSON（「# 」で始まる見出しの次の行） */
function jsonOf(user: string): unknown {
  const line = user.split("\n").find((l) => l.startsWith("{"));
  return JSON.parse(line ?? "null");
}

describe("どのプロンプトにも共通", () => {
  it("状態は字下げなしのJSONで送る", () => {
    for (const [name, p] of Object.entries(prompts())) {
      const line = p.user.split("\n").find((l) => l.startsWith("{"));
      expect(line, name).toBeDefined();
      expect(() => JSON.parse(line!), name).not.toThrow();
      expect(line, name).not.toMatch(/": /);
    }
  });

  it("システム部分は状態によらず同じ", () => {
    const later = sampleState();
    later.turn = 9;
    later.eventHistory = [];
    later.pendingDecision = { eventId: "ev-2", question: "話す？" };
    const a = prompts();
    const b = prompts(later);
    for (const key of Object.keys(a) as (keyof typeof a)[]) expect(b[key].system, key).toBe(a[key].system);
  });

  it("どのプロンプトにも本人が否定した人物像を含まない", () => {
    for (const [name, p] of Object.entries(prompts())) {
      expect(p.user + p.system, name).not.toContain("将来的に起業したい");
      expect(p.user, name).not.toContain("pf-3");
    }
  });
});

describe("buildInterpretActionPrompt", () => {
  it("システム部分に「feasible は世界のルールに反するかだけで決め、成功しそうかは考えない」が入り、入力の文と主人公が知っている事実だけを含む", () => {
    const s = sampleState();
    s.facts.push({ id: "fact-secret", content: "SECRET_FACT_CONTENT", knownByProtagonist: false });
    const p = buildInterpretActionPrompt(s, "友人Aに話しかける");
    expect(p.system).toContain("feasible は世界のルールに反するかだけで決め、成功しそうかは考えない");
    expect(p.user).toContain("友人Aに話しかける");
    expect(p.user).toContain("fact-ability");
    expect(p.user).not.toContain("SECRET_FACT_CONTENT");
  });
});

describe("buildWorldEventPrompt", () => {
  it("タネの人物は含み、関係のない人物の詳細は含まない", () => {
    const s = sampleState();
    s.characters.push(...charactersFromPeople(samplePersona().people));
    const p = buildWorldEventPrompt({ state: s, persona: samplePersona(), seed, at: s.currentDate, action });
    expect(p.user).toContain("友人A");
    expect(p.user).not.toContain("npc-prof");
    expect(p.user).not.toContain("学生に自力で学んでほしい");
    expect(p.user).not.toContain("タク");
  });

  it("タネのカテゴリ・伏線・起きた日・このターンの行動と結果を含む", () => {
    const at = "2026-12-08T09:00:00+09:00";
    const p = buildWorldEventPrompt({ state: sampleState(), persona: samplePersona(), seed, at, action });
    const world = JSON.stringify(jsonOf(p.user));
    expect(world).toContain("relationship");
    expect(world).toContain("th-1");
    expect(world).toContain(at);
    expect(world).toContain("友人Aと話す");
    expect(world).toContain("success");
  });

  it("長いゲームでも増えすぎない：人物の記憶・最近の変化は直近3件、直近の出来事は4件だけ", () => {
    const s = sampleState();
    s.characters[0].memories = Array.from({ length: 20 }, (_, i) => `MEM${i}`);
    s.characters[0].relationship.recentChanges = Array.from({ length: 20 }, (_, i) => `CHG${i}`);
    for (let i = 3; i <= 30; i++) s.eventHistory.push({ id: `ev-${i}`, turn: i, at: s.currentDate, title: `T${i}`, summary: "s", category: "daily", causeEventIds: [], outcome: null });
    const p = buildWorldEventPrompt({ state: s, persona: samplePersona(), seed, at: s.currentDate, action });
    expect(p.user).toContain("MEM19");
    expect(p.user).not.toContain("MEM16");
    expect(p.user).toContain("CHG19");
    expect(p.user).not.toContain("CHG16");
    expect(p.user).toContain("ev-30");
    expect(p.user).not.toContain("ev-26");
  });

  it("システム部分に「タイトルと要約は、その場面で描写される内容だけを書き、まだ明かさない秘密は add_fact と open_thread にだけ書く」が入っている", () => {
    const p = buildWorldEventPrompt({ state: sampleState(), persona: samplePersona(), seed, at: sampleState().currentDate, action });
    expect(p.system).toContain("タイトルと要約は、その場面で描写される内容だけを書き、まだ明かさない秘密は add_fact と open_thread にだけ書く");
  });
});

describe("buildNarrationPrompt", () => {
  it("成否と経過日数を含む", () => {
    const world = JSON.stringify(jsonOf(buildNarrationPrompt(narration()).user));
    expect(world).toContain("success");
    expect(world).toContain('"elapsedDays":7');
  });

  it("未公開の材料を含まない（伏線の説明・knownFactIds・目的・記憶・世界の出来事の add_fact／open_thread の中身。世界の出来事はタイトルと要約だけ）", () => {
    const hide = (s: WorldState) => {
      s.threads[0].description = "SECRET_THREAD";
      s.characters[0].goals = ["SECRET_GOAL"];
      s.characters[0].memories = ["SECRET_MEMORY"];
      s.characters[0].knownFactIds = ["SECRET_FACT_ID"];
      s.facts.push({ id: "SECRET_FACT_ID", content: "SECRET_FACT_CONTENT", knownByProtagonist: false });
      return s;
    };
    const event = worldEvent({
      effects: [
        { type: "add_fact", fact: { id: "f-new", content: "SECRET_ADD_FACT" }, knownByProtagonist: false, characterIds: ["npc-a"] },
        { type: "open_thread", thread: { id: "th-new", description: "SECRET_OPEN_THREAD" } },
      ],
    });
    const p = buildNarrationPrompt(narration({ before: hide(sampleState()), after: hide(sampleState()), worldEvent: event }));
    for (const word of ["SECRET_THREAD", "SECRET_GOAL", "SECRET_MEMORY", "SECRET_FACT_ID", "SECRET_FACT_CONTENT", "SECRET_ADD_FACT", "SECRET_OPEN_THREAD", "f-new", "th-new"]) {
      expect(p.user + p.system, word).not.toContain(word);
    }
    expect(p.user).toContain("友人Aの相談");
    expect(p.user).toContain("友人Aが課題のことで相談してきた");
  });

  it("保留していた決断があれば、その問いを含む", () => {
    const p = buildNarrationPrompt(narration({ respondedDecision: { eventId: "ev-2", question: "能力のことを話す？" } }));
    expect(p.user).toContain("能力のことを話す？");
  });
});

describe("buildChoicesPrompt", () => {
  it("保留中の決断があれば、その問いを含む", () => {
    const s = sampleState();
    s.pendingDecision = { eventId: "ev-2", question: "友人Aの誘いに乗る？" };
    expect(buildChoicesPrompt({ state: s, persona: samplePersona(), narrative: "物語" }).user).toContain("友人Aの誘いに乗る？");
  });

  it("主人公が知らない事実・登場人物の目的は含まない", () => {
    const s = sampleState();
    s.facts.push({ id: "fact-secret", content: "SECRET_FACT_CONTENT", knownByProtagonist: false });
    const p = buildChoicesPrompt({ state: s, persona: samplePersona(), narrative: "物語" });
    expect(p.user).not.toContain("SECRET_FACT_CONTENT");
    expect(p.user).not.toContain("卒業までに作品を作りたい");
  });
});
