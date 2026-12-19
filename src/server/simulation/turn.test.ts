import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { TurnStreamEvent, type AdvanceRequest } from "@/contracts/schemas";
import { applyEffects } from "@/lib/engine/apply";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { buildInitialWorld, charactersFromPeople } from "@/lib/engine/relations";
import { WorldState, type Choice, type EventCandidate, type SimulationOutput } from "@/lib/engine/schema";
import { seededRng } from "@/lib/engine/scoring";
import { advanceTime } from "@/lib/engine/time";
import { AiError } from "@/server/ai/errors";
import { MockWorldLineAi } from "@/server/ai/mock";
import type { ProposeEventsInput, WorldLineAi } from "@/server/ai/port";
import { buildWorldEventPrompt } from "./prompts";
import { runTurn, type TurnInput, type TurnProgress, type TurnResult } from "./turn";

type Action = z.infer<typeof AdvanceRequest>["action"];

/** 呼び出しを数え、必要なら proposeEvents を差し替えられる mock */
class SpyAi extends MockWorldLineAi {
  calls = { interpretAction: 0, proposeEvents: 0, narrateTurn: 0, proposeChoices: 0, detectCastChanges: 0 };
  /** 呼ばれた順（描写・顔ぶれの判定・選択肢） */
  order: string[] = [];
  castInputs: Parameters<WorldLineAi["detectCastChanges"]>[0][] = [];
  eventInputs: ProposeEventsInput[] = [];
  narrateInputs: Parameters<WorldLineAi["narrateTurn"]>[0][] = [];
  choiceInputs: Parameters<WorldLineAi["proposeChoices"]>[0][] = [];
  constructor(private readonly events?: (input: ProposeEventsInput) => Promise<SimulationOutput>) {
    super(0);
  }
  override async interpretAction(input: Parameters<WorldLineAi["interpretAction"]>[0]) {
    this.calls.interpretAction++;
    return super.interpretAction(input);
  }
  override async proposeEvents(input: ProposeEventsInput) {
    this.calls.proposeEvents++;
    this.eventInputs.push(input);
    return this.events ? this.events(input) : super.proposeEvents(input);
  }
  override async *narrateTurn(input: Parameters<WorldLineAi["narrateTurn"]>[0]) {
    this.calls.narrateTurn++;
    this.narrateInputs.push(input);
    yield* super.narrateTurn(input);
    this.order.push("narrateTurn");
  }
  override async detectCastChanges(input?: Parameters<WorldLineAi["detectCastChanges"]>[0]) {
    this.calls.detectCastChanges++;
    if (input) this.castInputs.push(input);
    this.order.push("detectCastChanges");
    return super.detectCastChanges();
  }
  override async proposeChoices(input: Parameters<WorldLineAi["proposeChoices"]>[0]) {
    this.calls.proposeChoices++;
    this.choiceInputs.push(input);
    this.order.push("proposeChoices");
    return super.proposeChoices(input);
  }
}

const persona = samplePersona();

function stateWithPeople(): WorldState {
  const s = sampleState();
  s.characters.push(...charactersFromPeople(persona.people));
  return s;
}

const choices: Choice[] = [
  { id: "c-talk", label: "友人Aと話す", kind: "persona_aligned", intent: { kind: "talk", targetCharacterId: "npc-a", factId: null, approach: "normal", summary: "友人Aと話す" } },
  { id: "c-ghost", label: "幽霊に話しかける", kind: "unexpected", intent: { kind: "talk", targetCharacterId: "ghost", factId: null, approach: "bold", summary: "幽霊に話しかける" } },
];

function input(overrides: Partial<TurnInput> = {}): TurnInput {
  return {
    ai: new SpyAi(),
    persona,
    state: stateWithPeople(),
    action: { type: "choice", choiceId: "c-talk" },
    choices,
    timeSkip: "week",
    rng: seededRng(1),
    worldEvent: "never",
    ...overrides,
  };
}

async function run(i: TurnInput): Promise<{ events: TurnProgress[]; result: TurnResult }> {
  const gen = runTurn(i);
  const events: TurnProgress[] = [];
  for (;;) {
    const next = await gen.next();
    if (next.done) return { events, result: next.value };
    events.push(next.value);
  }
}

function eventCandidate(overrides: Partial<EventCandidate> = {}): EventCandidate {
  return {
    id: "ev-world",
    title: "友人Aの相談",
    description: "友人Aが相談してきた",
    category: "relationship",
    causeEventIds: [],
    relatedPersonaFactIds: [],
    involvedCharacterIds: [],
    requiredKnowledge: [],
    effects: [{ type: "change_stat", stat: "stamina", delta: 10 }],
    requiresPlayerDecision: false,
    decisionQuestion: null,
    ...overrides,
  };
}

/** タネに合わせて1件だけ返す proposeEvents */
const oneEvent = (overrides: Partial<EventCandidate> = {}) => async (i: ProposeEventsInput) => ({
  candidates: [eventCandidate({ category: i.seed.category, ...overrides })],
});

const daysBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

describe("runTurn", () => {
  it("途中経過はすべて TurnStreamEvent のスキーマを通り、action_resolved →（event_selected）→ narrative_delta… の順", async () => {
    const { events } = await run(input({ worldEvent: "always" }));
    for (const e of events) TurnStreamEvent.parse(e);
    const types = events.map((e) => e.type);
    expect(types[0]).toBe("action_resolved");
    expect(types[1]).toBe("event_selected");
    expect(types.slice(2).every((t) => t === "narrative_delta")).toBe(true);
    expect(types.length).toBeGreaterThan(3);
  });

  it("選択肢から進めると interpretAction を呼ばない。自由入力なら1回呼ぶ", async () => {
    const a = new SpyAi();
    await run(input({ ai: a }));
    expect(a.calls.interpretAction).toBe(0);
    const b = new SpyAi();
    await run(input({ ai: b, action: { type: "free_text", text: "先生に相談する" } }));
    expect(b.calls.interpretAction).toBe(1);
  });

  it("使えなくなった選択肢（相手がいない intent）なら、その文を interpretAction で読み替える", async () => {
    const ai = new SpyAi();
    const { result } = await run(input({ ai, action: { type: "choice", choiceId: "c-ghost" } }));
    expect(ai.calls.interpretAction).toBe(1);
    expect(result.choiceTaken).toEqual({ type: "choice", choiceId: "c-ghost", label: "幽霊に話しかける" });
    const record = result.state.eventHistory.find((e) => e.id === `action-t${sampleState().turn + 1}`);
    expect(record?.title).toBe("幽霊に話しかける");
  });

  it("主人公が知らない事実を打ち明ける自由入力でも、落ちずに相手・事実なしの other として進む", async () => {
    const s = stateWithPeople();
    s.facts = [{ id: "fact-secret", content: "秘密", knownByProtagonist: false }];
    // 偽の読み替え：知らない事実を対象にした行動の形を返す
    const ai = new SpyAi();
    ai.interpretAction = async () => ({
      intent: { kind: "reveal", targetCharacterId: "npc-a", factId: "fact-secret", approach: "normal", summary: "秘密を打ち明ける" },
      feasible: true,
    });
    const { result } = await run(input({ ai, state: s, action: { type: "free_text", text: "秘密を打ち明ける" } }));
    expect(ai.narrateInputs[0].action.intent).toMatchObject({ kind: "other", targetCharacterId: null, factId: null });
    expect(() => WorldState.parse(result.state)).not.toThrow();
  });

  it("1ターンのAIの呼び出し：narrateTurn・proposeChoices は1回、proposeEvents は0か1回（1年進めても同じ）", async () => {
    for (const worldEvent of ["auto", "always", "never"] as const) {
      for (let seed = 0; seed < 5; seed++) {
        const ai = new SpyAi();
        await run(input({ ai, worldEvent, timeSkip: "year", rng: seededRng(seed) }));
        expect(ai.calls.narrateTurn).toBe(1);
        expect(ai.calls.proposeChoices).toBe(1);
        expect(ai.calls.proposeEvents).toBeLessThanOrEqual(1);
      }
    }
  });

  it('worldEvent: "never" なら proposeEvents を呼ばず、全日数が経過する。"always" なら1回呼ぶ', async () => {
    const never = new SpyAi();
    const { result } = await run(input({ ai: never, worldEvent: "never", timeSkip: "week" }));
    expect(never.calls.proposeEvents).toBe(0);
    expect(result.elapsedDays).toBe(7);
    expect(daysBetween(sampleState().currentDate, result.state.currentDate)).toBe(7);
    const always = new SpyAi();
    await run(input({ ai: always, worldEvent: "always" }));
    expect(always.calls.proposeEvents).toBe(1);
  });

  it("時間は日付の順：出来事の効果は、出来事の日までの経過のあとに適用され、残りの経過は出来事のあとにかかる（決断不要）", async () => {
    for (let seed = 0; seed < 8; seed++) {
      const s = stateWithPeople();
      s.protagonist.stats.stamina = 0;
      const ai = new SpyAi(oneEvent());
      const { result } = await run(input({ ai, state: s, worldEvent: "always", timeSkip: "month", rng: seededRng(seed) }));
      const { state: atEvent, at } = ai.eventInputs[0];
      const day = daysBetween(s.currentDate, at);
      const expected = advanceTime(applyEffects(atEvent, [{ type: "change_stat", stat: "stamina", delta: 10 }], "ev-world"), 30 - day);
      expect(result.state.protagonist.stats).toEqual(expected.protagonist.stats);
      expect(result.elapsedDays).toBe(30);
    }
  });

  it("narrateTurn には、採用した世界の出来事の起きた日時と、主人公のいない場面か（タネの withoutProtagonist）を渡す。出来事が無ければ null", async () => {
    const seen = new Set<boolean>();
    let laterEnd = 0;
    for (let seed = 0; seed < 40; seed++) {
      const ai = new SpyAi();
      const { result } = await run(input({ ai, worldEvent: "always", timeSkip: "month", rng: seededRng(seed) }));
      const narrate = ai.narrateInputs[0];
      if (!narrate.worldEvent) {
        expect(narrate.worldEventScene).toBeNull();
        continue;
      }
      const { at, seed: eventSeed } = ai.eventInputs[0];
      expect(narrate.worldEventScene).toEqual({ at, withoutProtagonist: eventSeed.withoutProtagonist });
      seen.add(eventSeed.withoutProtagonist);
      // 決断の無い出来事のあとも時間は進むので、ターンの終わりの日時とは別に渡す
      if (at !== result.state.currentDate) laterEnd++;
    }
    expect([...seen].sort()).toEqual([false, true]);
    expect(laterEnd).toBeGreaterThan(0);
    const never = new SpyAi();
    await run(input({ ai: never, worldEvent: "never" }));
    expect(never.narrateInputs[0].worldEventScene).toBeNull();
  });

  it("自由入力が世界のルールに反した（feasible=false）ときだけ、描写と世界の出来事に ruleViolation: true を渡す（設計書 2026-12-19 試遊の修正 2）", async () => {
    class InfeasibleAi extends SpyAi {
      override async interpretAction(i: Parameters<WorldLineAi["interpretAction"]>[0]) {
        return { ...(await super.interpretAction(i)), feasible: false };
      }
    }
    const blocked = new InfeasibleAi(oneEvent());
    await run(input({ ai: blocked, action: { type: "free_text", text: "時間を1時間止める" }, worldEvent: "always" }));
    expect(blocked.narrateInputs[0].action.ruleViolation).toBe(true);
    expect(blocked.eventInputs[0].action.ruleViolation).toBe(true);

    const chosen = new SpyAi(oneEvent());
    await run(input({ ai: chosen, worldEvent: "always" }));
    expect(chosen.narrateInputs[0].action.ruleViolation).toBe(false);
    expect(chosen.eventInputs[0].action.ruleViolation).toBe(false);
  });

  it("narrateTurn には、進める元のターンの本文を previousNarrative として渡す（場所と状況を前のターンから続けるため）", async () => {
    const ai = new SpyAi();
    await run(input({ ai, previousNarrative: "ラウンジのカウンターで、黒田がカップを置いた。" }));
    expect(ai.narrateInputs[0].previousNarrative).toBe("ラウンジのカウンターで、黒田がカップを置いた。");
  });

  it("proposeEvents に渡す状態の日付と at は、開始日ではなく出来事の日", async () => {
    let checked = 0;
    for (let seed = 0; seed < 10; seed++) {
      const ai = new SpyAi(oneEvent());
      await run(input({ ai, worldEvent: "always", timeSkip: "month", rng: seededRng(seed) }));
      const { state, at } = ai.eventInputs[0];
      expect(state.currentDate).toBe(at);
      if (at !== sampleState().currentDate) checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("決断が必要な出来事なら、経過日数は出来事の日まで、pendingDecision の question は候補の decisionQuestion、次の選択肢はその問いに触れる", async () => {
    const ai = new SpyAi(oneEvent({ requiresPlayerDecision: true, decisionQuestion: "友人Aの相談に乗る？" }));
    const { events, result } = await run(input({ ai, worldEvent: "always", timeSkip: "month", rng: seededRng(3) }));
    const { at, state: atEvent } = ai.eventInputs[0];
    expect(result.elapsedDays).toBe(daysBetween(sampleState().currentDate, at));
    expect(result.state.currentDate).toBe(at);
    expect(result.state.pendingDecision).toEqual({ eventId: "ev-world", question: "友人Aの相談に乗る？" });
    expect(result.state.protagonist.stats).toEqual(applyEffects(atEvent, eventCandidate().effects, "ev-world").protagonist.stats);
    expect(result.choices.some((c) => c.label.includes("友人Aの相談に乗る？"))).toBe(true);
    expect(events.some((e) => e.type === "event_selected")).toBe(true);
  });

  it("次のターン：pendingDecision は消え、行動の記録の causeEventIds に決断の出来事が入り、narrateTurn に respondedDecision が渡る（決断と関係のない行動でも同じ）", async () => {
    const s = stateWithPeople();
    s.pendingDecision = { eventId: "ev-2", question: "能力のことを話す？" };
    const ai = new SpyAi();
    const { result } = await run(input({ ai, state: s, action: { type: "free_text", text: "家でゆっくり休む" } }));
    expect(result.state.pendingDecision).toBeNull();
    expect(result.state.eventHistory.find((e) => e.id === `action-t${s.turn + 1}`)?.causeEventIds).toEqual(["ev-2"]);
    expect(ai.narrateInputs[0].respondedDecision).toEqual({ eventId: "ev-2", question: "能力のことを話す？" });
  });

  it("選択肢から選んだ行動は、feasible によらず抽選される", async () => {
    const levels = new Set<string>();
    for (let seed = 0; seed < 30; seed++) {
      const ai = new SpyAi();
      ai.interpretAction = async () => {
        throw new Error("呼ばれてはいけない");
      };
      const { result } = await run(input({ ai, rng: seededRng(seed) }));
      levels.add(result.outcome);
    }
    expect(levels.has("success")).toBe(true);
  });

  it("ルールに反する自由入力（feasible=false）は、必ず failure", async () => {
    for (let seed = 0; seed < 10; seed++) {
      const { result } = await run(input({ action: { type: "free_text", text: "時間を100秒止める" }, rng: seededRng(seed) }));
      expect(result.outcome).toBe("failure");
    }
  });

  it("TurnResult の outcome は行動の記録の outcome と同じ。elapsedDays は実際に経過した日数", async () => {
    const { events, result } = await run(input({ timeSkip: "hours" }));
    const record = result.state.eventHistory.find((e) => e.id === `action-t${sampleState().turn + 1}`);
    expect(result.outcome).toBe(record?.outcome);
    expect(events[0]).toEqual({ type: "action_resolved", action: { summary: "友人Aと話す", level: result.outcome } });
    expect(result.elapsedDays).toBe(0.25);
    expect(result.state.turn).toBe(sampleState().turn + 1);
  });

  it("世界の出来事の候補がすべて検証で落ちたら、世界の出来事なしでターンが進む", async () => {
    const ai = new SpyAi(async () => ({ candidates: [eventCandidate({ category: "society", involvedCharacterIds: ["ghost"] })] }));
    const { events, result } = await run(input({ ai, worldEvent: "always", timeSkip: "week" }));
    expect(ai.calls.proposeEvents).toBe(1);
    expect(events.some((e) => e.type === "event_selected")).toBe(false);
    expect(result.elapsedDays).toBe(7);
    expect(result.state.eventHistory.some((e) => e.id === "ev-world")).toBe(false);
  });

  it("世界の出来事が次の行動 ID を使ったら、付け替えて採用する。保留中の決断と次の行動の因果は付け替え後の出来事を指し、履歴のIDは重ならない", async () => {
    const state = sampleState();
    const collision = { id: `action-t${state.turn + 2}`, requiresPlayerDecision: true, decisionQuestion: "相談に乗る？" };
    const first = await run(input({ state, ai: new SpyAi(oneEvent(collision)), worldEvent: "always" }));
    const selected = first.events.find((e): e is Extract<TurnProgress, { type: "event_selected" }> => e.type === "event_selected");
    const renamed = `ev-t${state.turn + 1}-1`;
    expect(selected?.event.id).toBe(renamed);
    expect(first.result.state.pendingDecision).toEqual({ eventId: renamed, question: "相談に乗る？" });
    const next = await run(input({ state: first.result.state }));
    expect(next.result.state.eventHistory.filter((event) => event.id === collision.id)).toMatchObject([
      { outcome: next.result.outcome, causeEventIds: [renamed] },
    ]);
    const ids = next.result.state.eventHistory.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("世界の出来事の候補がすべて文のUUIDで落ちても、世界の出来事なしでターンが最後まで進む", async () => {
    const ai = new SpyAi(oneEvent({ description: "3f2a9c1e-8b4d-4e2a-9f1c-0a1b2c3d4e5f のことが気になる" }));
    const { events, result } = await run(input({ ai, worldEvent: "always", timeSkip: "week" }));
    expect(ai.calls.proposeEvents).toBe(1);
    expect(events.some((e) => e.type === "event_selected")).toBe(false);
    expect(events.some((e) => e.type === "narrative_delta")).toBe(true);
    expect(result.elapsedDays).toBe(7);
    expect(result.choices.length).toBeGreaterThanOrEqual(2);
  });

  it("次の選択肢の文言の末尾にある、行動の種類のタグを取り除く", async () => {
    class TaggedAi extends SpyAi {
      originals: string[] = [];
      override async proposeChoices(i: Parameters<WorldLineAi["proposeChoices"]>[0]) {
        const out = await super.proposeChoices(i);
        this.originals = out.choices.map((c) => c.label);
        return { ...out, choices: out.choices.map((c) => ({ ...c, label: `${c.label}（${c.intent.kind}）` })) };
      }
    }
    const ai = new TaggedAi();
    const { result } = await run(input({ ai }));
    expect(result.choices.map((c) => c.label)).toEqual(ai.originals);
  });

  it("描写のあと、選択肢の前に、顔ぶれの変化を signal つきで判定する", async () => {
    const ai = new SpyAi();
    const controller = new AbortController();
    await run(input({ ai, signal: controller.signal }));
    expect(ai.order).toEqual(["narrateTurn", "detectCastChanges", "proposeChoices"]);
    expect(ai.castInputs[0].signal).toBe(controller.signal);
    expect(ai.castInputs[0].narrative).toBe(ai.choiceInputs[0].narrative);
  });

  it("加わった人物は、選択肢に渡す状態と結果の状態に入る", async () => {
    class MeetAi extends SpyAi {
      override async *narrateTurn() {
        yield "あなたは隣の席の黒田に声をかけた。「よろしく」と黒田は笑った。";
      }
      override async detectCastChanges(i: Parameters<WorldLineAi["detectCastChanges"]>[0]) {
        await super.detectCastChanges(i);
        return { joined: [{ name: "黒田", role: "同じ講義の学生", relationship: "講義で知り合った", goals: [], evidence: "「よろしく」と黒田は笑った" }], left: [] };
      }
    }
    const ai = new MeetAi();
    const { result } = await run(input({ ai }));
    const added = result.state.characters.find((c) => c.name === "黒田");
    expect(added?.id).toBe(`n-t${result.state.turn}-1`);
    expect(ai.choiceInputs[0].state.characters.some((c) => c.name === "黒田")).toBe(true);
    WorldState.parse(result.state);
  });

  it("保留中の決断を生んだ出来事の関係者は、退場の候補に入れない", async () => {
    const ai = new SpyAi(async (i) => ({
      candidates: [
        eventCandidate({ category: i.seed.category, involvedCharacterIds: i.seed.characterIds, requiresPlayerDecision: true, decisionQuestion: "相談に乗る？" }),
      ],
    }));
    const { result } = await run(input({ ai, state: sampleState(), worldEvent: "always" }));
    expect(result.state.pendingDecision).not.toBeNull();
    const involved = ai.eventInputs[0].seed.characterIds;
    expect(involved.length).toBeGreaterThan(0);
    expect(ai.castInputs[0].leavableIds).toEqual(sampleState().characters.map((c) => c.id).filter((id) => !involved.includes(id)));
  });

  it("決断が残るときは、出来事が人物IDを省いても、採用した出来事のタネの人物を退場の候補に入れない", async () => {
    const ai = new SpyAi(async (i) => ({
      candidates: [eventCandidate({ category: i.seed.category, involvedCharacterIds: [], requiresPlayerDecision: true, decisionQuestion: "秘密を打ち明ける？" })],
    }));
    const { result } = await run(input({ ai, state: sampleState(), worldEvent: "always" }));
    expect(result.state.pendingDecision).not.toBeNull();
    const seedIds = ai.eventInputs[0].seed.characterIds;
    expect(seedIds.length).toBeGreaterThan(0);
    for (const id of seedIds) expect(ai.castInputs[0].leavableIds).not.toContain(id);
  });

  it("登録した人は退場の候補に入れない", async () => {
    const ai = new SpyAi();
    await run(input({ ai }));
    expect(ai.castInputs[0].leavableIds).toEqual(["npc-a", "npc-prof"]);
  });

  it("顔ぶれの判定が AI_BUSY を投げたら、変化なしにせず、runTurn も失敗する", async () => {
    class BusyAi extends SpyAi {
      override async detectCastChanges(): Promise<never> {
        throw new AiError("AI_BUSY", "混雑しています");
      }
    }
    await expect(run(input({ ai: new BusyAi() }))).rejects.toMatchObject({ name: "AiError", code: "AI_BUSY" });
  });

  it("proposeEvents が AI_BUSY を投げたら、runTurn も AiError(AI_BUSY) で失敗する", async () => {
    const ai = new SpyAi(async () => {
      throw new AiError("AI_BUSY", "混雑しています");
    });
    await expect(run(input({ ai, worldEvent: "always" }))).rejects.toMatchObject({ name: "AiError", code: "AI_BUSY" });
  });

  it("結果の状態は WorldState のスキーマを通り、数値は0〜100の整数", async () => {
    for (let seed = 0; seed < 10; seed++) {
      const { result } = await run(input({ worldEvent: "auto", timeSkip: "year", rng: seededRng(seed) }));
      const s = WorldState.parse(result.state);
      for (const n of [...Object.values(s.protagonist.stats), ...s.characters.map((c) => c.trust), ...s.bonds.map((b) => b.closeness)]) {
        expect(Number.isInteger(n)).toBe(true);
      }
    }
  });

  it("eventTitle：世界の出来事があればそのタイトル、なければ行動の要約", async () => {
    expect((await run(input({ ai: new SpyAi(oneEvent()), worldEvent: "always" }))).result.eventTitle).toBe("友人Aの相談");
    expect((await run(input({ worldEvent: "never" }))).result.eventTitle).toBe("友人Aと話す");
  });

  it("runTurn は persona と元の状態を変更しない", async () => {
    const p = structuredClone(persona);
    const s = stateWithPeople();
    const before = structuredClone(s);
    await run(input({ persona: p, state: s, worldEvent: "always" }));
    expect(p).toEqual(persona);
    expect(s).toEqual(before);
  });

  it("初期選択肢で、ID が登録人物と重なった AI の人物に事実を打ち明けられる", async () => {
    const setup = { persona, title: "時間停止", premise: "時間を止められる", rules: [], startDate: sampleState().currentDate };
    const draft = await new MockWorldLineAi(0).createInitialWorld(setup);
    const registeredId = charactersFromPeople(persona.people)[0].id;
    draft.characters[0].id = registeredId;
    const choice = draft.choices.find((c) => c.intent.kind === "reveal")!;
    choice.intent.targetCharacterId = registeredId;
    const initial = buildInitialWorld(draft, setup);
    const { result } = await run(input({ ...initial, action: { type: "choice", choiceId: choice.id }, rng: () => 0 }));
    const informed = result.state.characters.filter((c) => c.knownFactIds.includes("fact-premise"));
    expect(informed).toMatchObject([{ name: draft.characters[0].name, registeredPersonId: null }]);
  });

  it("mock で30ターン続けても失敗せず、登録した人が世界の出来事に1回以上登場する", async () => {
    const mock = new MockWorldLineAi(0);
    const setup = { persona, title: "時間停止", premise: "時間を止められる", rules: [{ id: "r1", description: "10秒まで" }], startDate: "2026-12-02T08:00:00+09:00" };
    let { state, choices: current } = buildInitialWorld(await mock.createInitialWorld(setup), setup);
    const ai = new SpyAi();
    const rng = seededRng(5);
    const registered = new Set(state.characters.filter((c) => c.registeredPersonId !== null).map((c) => c.id));
    const skips = ["hours", "day", "week", "month", "year"] as const;
    for (let i = 0; i < 30; i++) {
      const action: Action = i % 3 === 2 ? { type: "free_text", text: "タクに能力のことを打ち明ける" } : { type: "choice", choiceId: current[i % current.length].id };
      const { result } = await run({ ai, persona, state, action, choices: current, timeSkip: skips[i % skips.length], rng, worldEvent: "auto" });
      state = WorldState.parse(result.state);
      current = result.choices;
    }
    expect(state.turn).toBe(30);
    expect(ai.calls.proposeEvents).toBeGreaterThan(0);
    expect(ai.eventInputs.some((e) => e.seed.characterIds.some((id) => registered.has(id)))).toBe(true);
  });
});

describe("runTurn（世界が行動に反応する）", () => {
  /** 目立つ行動の選択肢（能力を大胆に使う。相手なし） */
  const loud: Choice = {
    id: "c-loud",
    label: "能力で大胆にいたずらする",
    kind: "unexpected",
    intent: { kind: "use_ability", targetCharacterId: null, factId: null, approach: "bold", summary: "能力で大胆にいたずらする" },
  };
  /** 決まった値を返す乱数（0.5：反応のタネになるが噂にはならない／0.1：噂になる） */
  const constant = (v: number) => () => v;
  const actionId = `action-t${sampleState().turn + 1}`;

  it("反応の候補が別の原因IDを返しても、保存される出来事の原因は今のターンの行動IDだけ", async () => {
    const ai = new SpyAi(oneEvent({ category: "protagonist", causeEventIds: ["ev-1"] }));
    const { result } = await run(input({ ai, choices: [loud], action: { type: "choice", choiceId: "c-loud" }, worldEvent: "always", rng: constant(0.5) }));
    expect(ai.eventInputs[0].seed.reactsToAction).toBe(true);
    const saved = result.state.eventHistory.find((e) => e.id === "ev-world");
    expect(saved?.causeEventIds).toEqual([actionId]);
  });

  it("反応の候補が原因を空で返しても、原因は今のターンの行動IDになる", async () => {
    const ai = new SpyAi(oneEvent({ category: "protagonist", causeEventIds: [] }));
    const { result } = await run(input({ ai, choices: [loud], action: { type: "choice", choiceId: "c-loud" }, worldEvent: "always", rng: constant(0.5) }));
    expect(result.state.eventHistory.find((e) => e.id === "ev-world")?.causeEventIds).toEqual([actionId]);
  });

  it("1週間進めたターン：反応の出来事は行動の6時間後に保存され、決断待ちが無ければターンの終わりは1週間後のまま", async () => {
    const start = stateWithPeople();
    const ai = new SpyAi(oneEvent({ category: "protagonist" }));
    const { result } = await run(
      input({ ai, state: start, choices: [loud], action: { type: "choice", choiceId: "c-loud" }, timeSkip: "week", worldEvent: "always", rng: constant(0.5) }),
    );
    const saved = result.state.eventHistory.find((e) => e.id === "ev-world");
    expect(daysBetween(start.currentDate, saved!.at)).toBeCloseTo(0.25);
    expect(ai.eventInputs[0].at).toBe(saved!.at);
    expect(result.elapsedDays).toBe(7);
    expect(daysBetween(start.currentDate, result.state.currentDate)).toBeCloseTo(7);
  });

  it("主人公のいない場面で生まれた事実は、knownByProtagonist: true でも主人公は知らないものとして保存し、選択肢に知っている事実として渡さない", async () => {
    const ai = new SpyAi(
      oneEvent({
        category: "protagonist",
        title: "ふたりの噂話",
        description: "タクとミナが、あなたの話をしていた",
        effects: [{ type: "add_fact", fact: { id: "fact-rumor", content: "あなたが怪しいという噂" }, knownByProtagonist: true, characterIds: [] }],
      }),
    );
    const { result } = await run(input({ ai, choices: [loud], action: { type: "choice", choiceId: "c-loud" }, worldEvent: "always", rng: constant(0.1) }));
    expect(ai.eventInputs[0].seed.withoutProtagonist).toBe(true);
    expect(result.state.facts.find((f) => f.id === "fact-rumor")?.knownByProtagonist).toBe(false);
    const given = ai.choiceInputs[0];
    expect(given.state.facts.find((f) => f.id === "fact-rumor")?.knownByProtagonist).toBe(false);
    expect(given.unknownToProtagonist).toEqual({ title: "ふたりの噂話", summary: "タクとミナが、あなたの話をしていた" });
  });

  it("主人公のいる場面・出来事が無いターンでは、unknownToProtagonist は null", async () => {
    const withEvent = new SpyAi(oneEvent({ category: "protagonist" }));
    await run(input({ ai: withEvent, choices: [loud], action: { type: "choice", choiceId: "c-loud" }, worldEvent: "always", rng: constant(0.5) }));
    expect(withEvent.choiceInputs[0].unknownToProtagonist).toBeNull();
    const none = new SpyAi();
    await run(input({ ai: none }));
    expect(none.choiceInputs[0].unknownToProtagonist).toBeNull();
  });

  it("previousChoiceLabels に、前のターンの選択肢のラベルを最大4件（選ばれなかったものも）渡す（選択肢を4件にした。設計書 2026-12-19 試遊2回目）", async () => {
    const five: Choice[] = [
      choices[0],
      { ...choices[0], id: "c-2", label: "図書館で暖かく過ごす" },
      { ...choices[0], id: "c-3", label: "カフェの裏口を探る" },
      { ...choices[0], id: "c-4", label: "4件目" },
      { ...choices[0], id: "c-5", label: "5件目" },
    ];
    const ai = new SpyAi();
    await run(input({ ai, choices: five }));
    expect(ai.choiceInputs[0].previousChoiceLabels).toEqual(["友人Aと話す", "図書館で暖かく過ごす", "カフェの裏口を探る", "4件目"]);
  });

  it("反応のタネで選択肢を選んだときは、要約が抽象的でも、選んだラベルが出来事のプロンプトに届く（成否は level のまま）", async () => {
    const vague: Choice = {
      ...loud,
      label: "教室の時計を止めて、黒板の文字を消してみせる",
      intent: { ...loud.intent, summary: "能力を使う" },
    };
    const ai = new SpyAi(oneEvent({ category: "protagonist" }));
    await run(input({ ai, choices: [vague], action: { type: "choice", choiceId: "c-loud" }, worldEvent: "always", rng: constant(0.5) }));
    expect(ai.eventInputs[0].seed.reactsToAction).toBe(true);
    expect(ai.eventInputs[0].action.choiceLabel).toBe("教室の時計を止めて、黒板の文字を消してみせる");
    const world = JSON.parse(buildWorldEventPrompt(ai.eventInputs[0]).user.split("\n")[1]) as {
      thisTurnAction: { summary: string; choiceLabel: string | null; level: string };
    };
    expect(world.thisTurnAction.choiceLabel).toBe("教室の時計を止めて、黒板の文字を消してみせる");
    expect(world.thisTurnAction.summary).toBe("能力を使う");
    expect(world.thisTurnAction.level).toBe(ai.eventInputs[0].action.level);
  });

  it("反応ではないタネや自由入力の行動では、ラベルを出来事のプロンプトに渡さない", async () => {
    const quiet = new SpyAi(oneEvent({ category: "relationship" }));
    // 目立たない行動（talk・normal）のあとのタネは反応にならない
    await run(input({ ai: quiet, worldEvent: "always", rng: constant(0.5) }));
    expect(quiet.eventInputs[0].seed.reactsToAction).toBe(false);
    expect(quiet.eventInputs[0].action.choiceLabel).toBeNull();
    const free = new SpyAi(oneEvent({ category: "protagonist" }));
    await run(input({ ai: free, action: { type: "free_text", text: "教室で時間を止めて大胆にいたずらする" }, worldEvent: "always", rng: constant(0.5) }));
    expect(free.eventInputs[0].action.choiceLabel).toBeNull();
  });
});

describe("runTurn：選択肢の能力の決まりと目標（設計書 2026-12-19 試遊2回目 4・7）", () => {
  it("proposeChoices に渡る abilityRule は、ターンの終わりの状態から決まる", async () => {
    const ai = new SpyAi();
    const s = { ...stateWithPeople(), abilityLastActivatedAt: null };
    await run(input({ ai, state: s }));
    expect(ai.choiceInputs[0].abilityRule).toBe("require");
    const noAbility = { ...stateWithPeople(), abilityLastActivatedAt: null, protagonist: { ...stateWithPeople().protagonist, abilities: [] } };
    const ai2 = new SpyAi();
    await run(input({ ai: ai2, state: noAbility }));
    expect(ai2.choiceInputs[0].abilityRule).toBe("none");
  });

  it("goals が1件以上なら currentGoals を差し替え、0件（整えて空）なら前の目標のまま", async () => {
    class GoalAi extends SpyAi {
      constructor(private readonly goals: string[]) {
        super();
      }
      override async proposeChoices(i: Parameters<WorldLineAi["proposeChoices"]>[0]) {
        return { ...(await super.proposeChoices(i)), goals: this.goals };
      }
    }
    const before = stateWithPeople().protagonist.currentGoals;
    expect((await run(input({ ai: new GoalAi([" 声の主を探す ", "声の主を探す"]) }))).result.state.protagonist.currentGoals).toEqual(["声の主を探す"]);
    expect((await run(input({ ai: new GoalAi(["  "]) }))).result.state.protagonist.currentGoals).toEqual(before);
  });
});

describe("runTurn：能力の出番の強制と発動の記録（設計書 2026-12-19 試遊2回目 4）", () => {
  /** 丸2ターン premise が出ていない（turn 2・最後に出たのは 0）、発動の記録あり、習熟は戻りの影響を受けない 50 */
  const dueState = (): WorldState => {
    const s = stateWithPeople();
    s.turn = 2;
    s.premiseLastSeenTurn = 0;
    s.abilityLastActivatedAt = null;
    s.protagonist.stats.mastery = 50;
    return s;
  };
  const abilityChoice: Choice = {
    id: "c-ability",
    label: "そっと時間を止めてみる",
    kind: "unexpected",
    intent: { kind: "use_ability", targetCharacterId: null, factId: null, approach: "careful", summary: "そっと時間を止める" },
  };

  it("能力を使わない行動なら、auto でも world_change のタネで出来事を生成し、採用したら premiseLastSeenTurn を更新・習熟 +2。abilityLastActivatedAt は変えない", async () => {
    const ai = new SpyAi(oneEvent());
    const { events, result } = await run(input({ ai, state: dueState(), worldEvent: "auto", timeSkip: "hours" }));
    expect(ai.calls.proposeEvents).toBe(1);
    expect(ai.eventInputs[0].seed.category).toBe("world_change");
    expect(ai.eventInputs[0].seed.reactsToAction).toBe(false);
    expect(events.some((e) => e.type === "event_selected")).toBe(true);
    expect(result.state.premiseLastSeenTurn).toBe(3);
    expect(result.state.protagonist.stats.mastery).toBe(52);
    expect(result.state.abilityLastActivatedAt).toBeNull();
  });

  it("強制した world_change の候補がすべて検証で落ちたら、出来事なしで進み、premiseLastSeenTurn は変えない（次のターンにもう一度）", async () => {
    const ai = new SpyAi(oneEvent({ involvedCharacterIds: ["npc-nobody"] }));
    const { events, result } = await run(input({ ai, state: dueState(), worldEvent: "auto", timeSkip: "hours" }));
    expect(ai.calls.proposeEvents).toBe(1);
    expect(events.some((e) => e.type === "event_selected")).toBe(false);
    expect(result.state.premiseLastSeenTurn).toBe(0);
    expect(result.state.protagonist.stats.mastery).toBe(50);
  });

  it('worldEvent: "never" なら強制しない', async () => {
    const ai = new SpyAi(oneEvent());
    const { result } = await run(input({ ai, state: dueState(), worldEvent: "never", timeSkip: "hours" }));
    expect(ai.calls.proposeEvents).toBe(0);
    expect(result.state.premiseLastSeenTurn).toBe(0);
  });

  it("ルール違反でない use_ability の行動なら、premiseLastSeenTurn と abilityLastActivatedAt（行動の日時）を更新し、強制しない", async () => {
    const ai = new SpyAi(oneEvent());
    const start = dueState();
    const { result } = await run(input({ ai, state: start, choices: [abilityChoice], action: { type: "choice", choiceId: "c-ability" }, worldEvent: "auto", timeSkip: "hours", rng: seededRng(3) }));
    expect(ai.eventInputs.every((i) => i.seed.category !== "world_change" || i.seed.reactsToAction)).toBe(true);
    expect(result.state.premiseLastSeenTurn).toBe(3);
    expect(result.state.abilityLastActivatedAt).toBe(start.currentDate);
    // 今日はもう発動したので、次の選択肢では use_ability を出さない
    expect(ai.choiceInputs[0].abilityRule).toBe("forbid");
  });

  it("ルール違反の自由入力（feasible: false）なら、能力が出たことにせず（記録を変えず）、強制も止めない。行動の記録に ruleViolation を残す", async () => {
    const ai = new SpyAi(oneEvent());
    const { result } = await run(input({ ai, state: dueState(), action: { type: "free_text", text: "時間を30秒止める" }, worldEvent: "auto", timeSkip: "hours" }));
    expect(ai.eventInputs[0]?.seed.category).toBe("world_change");
    expect(result.state.abilityLastActivatedAt).toBeNull();
    expect(result.state.eventHistory.find((e) => e.id.startsWith("action-") && e.turn === 3)?.ruleViolation).toBe(true);
  });

  it("古い状態（abilityLastActivatedAt なし）は、日をまたいだターンのあと null（記録を始める）、同じ日なら無いまま（abilityRule は forbid）", async () => {
    const old = (): WorldState => {
      const s = dueState();
      delete s.abilityLastActivatedAt;
      return s;
    };
    const crossed = await run(input({ state: old(), worldEvent: "never", timeSkip: "week" }));
    expect(crossed.result.state.abilityLastActivatedAt).toBeNull();
    const ai = new SpyAi();
    const sameDay = await run(input({ ai, state: old(), worldEvent: "never", timeSkip: "hours" }));
    expect(sameDay.result.state).not.toHaveProperty("abilityLastActivatedAt");
    expect(ai.choiceInputs[0].abilityRule).toBe("forbid");
  });
});
