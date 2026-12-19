import { describe, expect, it } from "vitest";
import { CastChangeOutput, ChoicesOutput, InitialWorldOutput, PersonaInferenceOutput, WorldSetupOutput } from "@/contracts/ai";
import { buildCastChangeSchema } from "@/lib/engine/cast";
import { AdvanceRequest, CreateWorldRequest, WorldSetupProposal } from "@/contracts/schemas";
import { applyEvent } from "@/lib/engine/apply";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { SimulationOutput, WorldState, type UserPersona } from "@/lib/engine/schema";
import { buildInitialState, buildInitialWorld } from "@/lib/engine/relations";
import { selectEvent, seededRng } from "@/lib/engine/scoring";
import { buildChoicesOutputSchema, buildInterpretationSchema } from "@/lib/engine/action-schema";
import { validateIntent } from "@/lib/engine/action";
import { charactersFromPeople } from "@/lib/engine/relations";
import { buildSimulationOutputSchema } from "@/lib/engine/simulation-schema";
import { validateCandidate } from "@/lib/engine/validate";
import { chooseWorldEventSeed } from "@/lib/engine/world-events";
import { MockWorldLineAi } from "./mock";
import type { WorldLineAi } from "./port";

const ai = new MockWorldLineAi(0);
const persona = samplePersona();
const state = sampleState();
const action = { intent: { kind: "talk" as const, targetCharacterId: "npc-a", factId: null, approach: "normal" as const, summary: "友人Aと話す" }, level: "success" as const, eventId: "ev-2" };

/** 身近な人2人（タク・ミナ）を登場人物に加えた状態 */
function stateWithPeople() {
  const s = sampleState();
  s.characters.push(...charactersFromPeople(persona.people));
  return s;
}

/** API（CreatePersonaRequest など）が受け付ける上限いっぱいの入力 */
const maxPersona: UserPersona = {
  ...persona,
  occupation: "職".repeat(50),
  interests: Array.from({ length: 10 }, (_, i) => `${i}`.padEnd(30, "趣")),
  values: Array.from({ length: 5 }, (_, i) => `${i}`.padEnd(30, "値")),
  dailyLife: "日".repeat(500),
};
const maxPremise = "前".repeat(200);

describe("MockWorldLineAi は AI出力の契約を満たす", () => {
  it("detectCastChanges：顔ぶれを変えない（退場の候補で絞ったスキーマと契約を通る）", async () => {
    const port: WorldLineAi = ai;
    const output = await port.detectCastChanges({ state: sampleState(), narrative: "黒田と話した。", worldEvent: null, unknownToProtagonist: null, leavableIds: ["npc-a"] });
    buildCastChangeSchema(["npc-a"]).parse(output);
    expect(CastChangeOutput.parse(output)).toEqual({ joined: [], left: [] });
  });

  it("inferPersonaFacts（上限いっぱいの入力でも）", async () => {
    PersonaInferenceOutput.parse(await ai.inferPersonaFacts({ persona }));
    PersonaInferenceOutput.parse(await ai.inferPersonaFacts({ persona: maxPersona }));
  });

  it("inferPersonaFacts：既にある項目・否定された項目は推測し直さない", async () => {
    const first = await ai.inferPersonaFacts({ persona });
    const rejected = first.facts[0].content;
    const again = await ai.inferPersonaFacts({
      persona: { ...persona, facts: [...persona.facts, { id: "x", category: "value", content: rejected, source: "ai_inference", status: "rejected" }] },
    });
    expect(again.facts.map((f) => f.content)).not.toContain(rejected);
  });

  it("proposeWorldSetup：上限の premise でも、AI出力とAPI（提案・作成リクエスト）の両方の契約を満たす", async () => {
    for (const premise of ["明日100億円を手に入れる", maxPremise]) {
      const out = WorldSetupOutput.parse(await ai.proposeWorldSetup({ persona: maxPersona, premise }));
      // APIの応答に変換できる
      WorldSetupProposal.parse({ ...out, premise, questions: out.questions.map((q, i) => ({ id: `q${i + 1}`, ...q })) });
      // 提案された title と rules は、そのまま作成リクエストに使える
      CreateWorldRequest.parse({ personaId: "p1", title: out.title, premise, rules: out.rules });
    }
  });

  it("createInitialWorld（上限いっぱいの入力でも）", async () => {
    const out = InitialWorldOutput.parse(
      await ai.createInitialWorld({
        persona: maxPersona,
        title: "t".repeat(50),
        premise: maxPremise,
        rules: [{ id: "r1", description: "d".repeat(200) }],
        startDate: "2026-12-02T08:00:00+09:00",
      }),
    );
    for (const c of out.choices) AdvanceRequest.parse({ requestId: crypto.randomUUID(), action: { type: "choice", choiceId: c.id } });
  });

  it("createInitialWorld の最初の選択肢は4件で、use_ability が無く、buildInitialWorld のあと全部使える（設計書 2026-12-19 試遊2回目）", async () => {
    const input = { persona, title: "時間停止", premise: "時間を止められる", rules: [{ id: "r1", description: "10秒まで" }], startDate: "2026-12-02T08:00:00+09:00" };
    const { state, choices } = buildInitialWorld(InitialWorldOutput.parse(await ai.createInitialWorld(input)), input);
    expect(choices).toHaveLength(4);
    expect(choices.some((c) => c.intent.kind === "use_ability")).toBe(false);
    for (const c of choices) expect(validateIntent(c.intent, state), c.id).toEqual([]);
  });

  it("createInitialWorld の出力を buildInitialState に通すと、登録した人が全員いる", async () => {
    const input = { persona, title: "時間停止", premise: "時間を止められる", rules: [{ id: "r1", description: "10秒まで" }], startDate: "2026-12-02T08:00:00+09:00" };
    const out = InitialWorldOutput.parse(await ai.createInitialWorld(input));
    const initial = WorldState.parse(buildInitialState(out, input));
    expect(initial.characters.flatMap((c) => (c.registeredPersonId === null ? [] : [c.registeredPersonId]))).toEqual(persona.people.map((p) => p.id));
  });

  it("proposeEvents（タネつき）の出力は、タネで絞ったスキーマと validateCandidate(seed つき) を通る", async () => {
    const s = stateWithPeople();
    for (let i = 0; i < 30; i++) {
      const seed = chooseWorldEventSeed(s, persona, "ev-2", seededRng(i));
      const output = await ai.proposeEvents({ persona, state: s, seed, at: s.currentDate, action });
      SimulationOutput.parse(output);
      buildSimulationOutputSchema(s, persona, { seed }).parse(output);
      for (const c of output.candidates) expect(validateCandidate(s, persona, c, { seed }), `${i} ${c.id}`).toEqual([]);
    }
  });

  it("proposeEvents：主人公のいないタネ（withoutProtagonist）では、どの候補も主人公に声をかけず、決断も求めない", async () => {
    const s = stateWithPeople();
    const seed = { category: "relationship" as const, characterIds: ["p-p-1", "p-p-2"], threadId: null, causeEventIds: [], withoutProtagonist: true };
    const { candidates } = await ai.proposeEvents({ persona, state: s, seed, at: s.currentDate, action });
    expect(candidates.length).toBeGreaterThan(0);
    for (const c of candidates) {
      expect(c.requiresPlayerDecision, c.id).toBe(false);
      expect(c.decisionQuestion, c.id).toBeNull();
      expect(c.description, c.id).not.toContain("主人公に");
      expect(validateCandidate(s, persona, c, { seed }), c.id).toEqual([]);
    }
  });

  it("proposeEvents の決断が必要な候補は decisionQuestion を持つ", async () => {
    const s = stateWithPeople();
    let decisions = 0;
    for (let i = 0; i < 20; i++) {
      const seed = chooseWorldEventSeed(s, persona, "ev-2", seededRng(i));
      for (const c of (await ai.proposeEvents({ persona, state: s, seed, at: s.currentDate, action })).candidates) {
        if (c.requiresPlayerDecision) {
          decisions++;
          expect(c.decisionQuestion?.trim()).toBeTruthy();
        }
      }
    }
    expect(decisions).toBeGreaterThan(0);
  });

  it("proposeEvents：10ターン続けても、毎ターンの候補がすべて検証を通る（IDが衝突しない）", async () => {
    let s = stateWithPeople();
    const rng = seededRng(1);
    for (let i = 0; i < 10; i++) {
      const seed = chooseWorldEventSeed(s, persona, s.eventHistory.at(-1)!.id, rng);
      const { candidates } = await ai.proposeEvents({ persona, state: s, seed, at: s.currentDate, action });
      for (const c of candidates) expect(validateCandidate(s, persona, c, { seed }), `turn ${s.turn} ${c.id}`).toEqual([]);
      const picked = selectEvent(candidates, s, persona, { rng })!;
      s = applyEvent(s, picked.candidate, s.currentDate);
    }
    expect(s.turn).toBe(state.turn + 10);
  });

  it("interpretAction の出力は buildInterpretationSchema を通り、intent は validateIntent に問題なし", async () => {
    for (const text of ["友人Aに能力のことを打ち明ける", "家でゆっくり休む", "時間を止めて課題を終わらせる", "先生に相談する"]) {
      const out = await ai.interpretAction({ persona, state, text });
      buildInterpretationSchema(state).parse(out);
      expect(validateIntent(out.intent, state), text).toEqual([]);
    }
    const reveal = await ai.interpretAction({ persona, state, text: "友人Aに能力のことを打ち明ける" });
    expect(reveal.intent).toMatchObject({ kind: "reveal", targetCharacterId: "npc-a", factId: "fact-ability" });
    expect(reveal.feasible).toBe(true);
  });

  it("主人公が知っている事実が無いときの「打ち明ける」は、reveal にしない（buildInterpretationSchema を通る）", async () => {
    const s = structuredClone(state);
    s.facts = s.facts.map((f) => ({ ...f, knownByProtagonist: false }));
    const out = await ai.interpretAction({ persona, state: s, text: "友人Aに能力のことを打ち明ける" });
    buildInterpretationSchema(s).parse(out);
    expect(out.intent.kind).not.toBe("reveal");
  });

  it("ルールに反する自由入力（mock では「100秒止める」）は feasible=false", async () => {
    expect((await ai.interpretAction({ persona, state, text: "時間を100秒止める" })).feasible).toBe(false);
  });

  it("切り詰めるとき、絵文字の途中で切らない（半端な1文字は jsonb に保存できない）", async () => {
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    // 99文字目から絵文字（2つ分の長さ）が始まり、100文字で切ると途中になる
    const text = `${"あ".repeat(99)}😀の話をする`;
    const out = await ai.interpretAction({ persona, state, text });
    expect(out.intent.summary).not.toMatch(lone);
    buildInterpretationSchema(state).parse(out);
    const setup = await ai.proposeWorldSetup({ persona, premise: `${"も".repeat(19)}😀だったら` });
    expect(setup.title).not.toMatch(lone);
  });

  it("世界にいない相手（「隣の席の人に話しかける」）は targetCharacterId=null・kind=other", async () => {
    const out = await ai.interpretAction({ persona, state, text: "隣の席の人に話しかける" });
    expect(out.intent.targetCharacterId).toBeNull();
    expect(out.intent.kind).toBe("other");
  });

  it("narrateTurn：行動・成否・経過日数・世界の出来事・応じた決断を、分割して返す", async () => {
    const seed = chooseWorldEventSeed(state, persona, "ev-2", seededRng(1));
    const event = (await ai.proposeEvents({ persona, state, seed, at: state.currentDate, action })).candidates[0];
    let text = "";
    const chunks: string[] = [];
    for await (const chunk of ai.narrateTurn({
      persona,
      before: state,
      after: state,
      action: { intent: action.intent, outcome: { level: "partial", chance: 0.5, effects: [] } },
      worldEvent: event,
      worldEventScene: { at: state.currentDate, withoutProtagonist: seed.withoutProtagonist },
      elapsedDays: 7,
      choiceTaken: { type: "free_text", text: "様子を見る" },
      respondedDecision: { eventId: "ev-2", question: "能力のことを話す？" },
    })) {
      chunks.push(chunk);
      text += chunk;
    }
    expect(chunks.length).toBeGreaterThan(1);
    expect(text).toContain("様子を見る");
    expect(text).toContain(event.title);
    expect(text).toContain("7日");
    expect(text).toContain("能力のことを話す？");
  });

  it("proposeChoices の出力は buildChoicesOutputSchema を通り、IDはそのまま次のターンに渡せる", async () => {
    for (const s of [state, stateWithPeople()]) {
      const out = buildChoicesOutputSchema(s, { abilityRule: "none" }).parse(
        await ai.proposeChoices({ persona, state: s, narrative: "...", previousChoiceLabels: [], unknownToProtagonist: null, abilityRule: "none" }),
      );
      ChoicesOutput.parse(out);
      for (const c of out.choices) {
        AdvanceRequest.parse({ requestId: crypto.randomUUID(), action: { type: "choice", choiceId: c.id } });
        expect(validateIntent(c.intent, s)).toEqual([]);
      }
    }
  });

  it("proposeChoices：4件で、require なら use_ability が1件、それ以外は0件。goals を返し、生成のスキーマを通る（設計書 2026-12-19 試遊2回目）", async () => {
    for (const s of [state, stateWithPeople()]) {
      for (const abilityRule of ["require", "optional", "forbid", "none"] as const) {
        const raw = await ai.proposeChoices({ persona, state: s, narrative: "...", previousChoiceLabels: [], unknownToProtagonist: null, abilityRule });
        const out = buildChoicesOutputSchema(s, { abilityRule }).parse(raw);
        expect(out.choices).toHaveLength(4);
        expect(out.choices.filter((c) => c.intent.kind === "use_ability")).toHaveLength(abilityRule === "require" ? 1 : 0);
        expect(out.goals).toEqual(s.protagonist.currentGoals.slice(0, 1));
        for (const c of out.choices) expect(validateIntent(c.intent, s)).toEqual([]);
      }
    }
  });

  it("proposeChoices：pendingDecision があれば、選択肢の文がその問いに触れる", async () => {
    const s = sampleState();
    s.pendingDecision = { eventId: "ev-2", question: "友人Aの誘いに乗る？" };
    const { choices } = await ai.proposeChoices({ persona, state: s, narrative: "...", previousChoiceLabels: [], unknownToProtagonist: null, abilityRule: "optional" });
    expect(choices.some((c) => c.label.includes("友人Aの誘いに乗る？"))).toBe(true);
  });
});
