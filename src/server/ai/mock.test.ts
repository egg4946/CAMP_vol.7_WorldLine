import { describe, expect, it } from "vitest";
import { ChoicesOutput, InitialWorldOutput, PersonaInferenceOutput, WorldSetupOutput } from "@/contracts/ai";
import { AdvanceRequest, CreateWorldRequest, WorldSetupProposal } from "@/contracts/schemas";
import { applyEvent } from "@/lib/engine/apply";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { SimulationOutput, WorldState, type UserPersona } from "@/lib/engine/schema";
import { buildInitialState } from "@/lib/engine/relations";
import { selectEvent, seededRng } from "@/lib/engine/scoring";
import { buildSimulationOutputSchema } from "@/lib/engine/simulation-schema";
import { validateCandidate } from "@/lib/engine/validate";
import { MockWorldLineAi } from "./mock";

const ai = new MockWorldLineAi(0);
const persona = samplePersona();
const state = sampleState();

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

  it("createInitialWorld の出力を buildInitialState に通すと、登録した人が全員いる", async () => {
    const input = { persona, title: "時間停止", premise: "時間を止められる", rules: [{ id: "r1", description: "10秒まで" }], startDate: "2026-12-02T08:00:00+09:00" };
    const out = InitialWorldOutput.parse(await ai.createInitialWorld(input));
    const initial = WorldState.parse(buildInitialState(out, input));
    expect(initial.characters.flatMap((c) => (c.registeredPersonId === null ? [] : [c.registeredPersonId]))).toEqual(persona.people.map((p) => p.id));
  });

  it("proposeEvents：契約・ターンごとのスキーマ・検証をすべて通る", async () => {
    const output = await ai.proposeEvents({ persona, state });
    SimulationOutput.parse(output);
    buildSimulationOutputSchema(state, persona).parse(output);
    for (const c of output.candidates) expect(validateCandidate(state, persona, c), c.id).toEqual([]);
  });

  it("proposeEvents：10ターン続けても、毎ターンの候補がすべて検証を通る（IDが衝突しない）", async () => {
    let s = state;
    const rng = seededRng(1);
    for (let i = 0; i < 10; i++) {
      const { candidates } = await ai.proposeEvents({ persona, state: s });
      buildSimulationOutputSchema(s, persona).parse({ candidates });
      for (const c of candidates) expect(validateCandidate(s, persona, c), `turn ${s.turn} ${c.id}`).toEqual([]);
      const picked = selectEvent(candidates, s, persona, { rng })!;
      s = applyEvent(s, picked.candidate, s.currentDate);
    }
    expect(s.turn).toBe(state.turn + 10);
  });

  it("narrateTurn：文章を分割して返す", async () => {
    const event = (await ai.proposeEvents({ persona, state })).candidates[0];
    let text = "";
    for await (const chunk of ai.narrateTurn({ persona, before: state, after: state, event, choiceTaken: { type: "free_text", text: "様子を見る" } })) {
      text += chunk;
    }
    expect(text).toContain("様子を見る");
    expect(text).toContain(event.title);
  });

  it("proposeChoices：IDは重複せず、そのまま次のターンに渡せる", async () => {
    const { choices } = ChoicesOutput.parse(await ai.proposeChoices({ persona, state, narrative: "..." }));
    for (const c of choices) AdvanceRequest.parse({ requestId: crypto.randomUUID(), action: { type: "choice", choiceId: c.id } });
  });
});
