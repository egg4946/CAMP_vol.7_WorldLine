import { describe, expect, it } from "vitest";
import { ChoicesOutput, InitialWorldOutput, PersonaInferenceOutput, WorldSetupOutput } from "@/contracts/ai";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { SimulationOutput } from "@/lib/engine/schema";
import { buildSimulationOutputSchema } from "@/lib/engine/simulation-schema";
import { validateCandidate } from "@/lib/engine/validate";
import { MockWorldLineAi } from "./mock";

const ai = new MockWorldLineAi(0);
const persona = samplePersona();
const state = sampleState();

describe("MockWorldLineAi は AI出力の契約を満たす", () => {
  it("inferPersonaFacts", async () => {
    PersonaInferenceOutput.parse(await ai.inferPersonaFacts({ persona }));
  });

  it("proposeWorldSetup", async () => {
    WorldSetupOutput.parse(await ai.proposeWorldSetup({ persona, premise: "明日100億円を手に入れる" }));
  });

  it("createInitialWorld", async () => {
    InitialWorldOutput.parse(
      await ai.createInitialWorld({ persona, title: "t", premise: "p", rules: [{ id: "r1", description: "d" }], startDate: "2026-12-02T08:00:00+09:00" }),
    );
  });

  it("proposeEvents：契約・ターンごとのスキーマ・検証をすべて通る", async () => {
    const output = await ai.proposeEvents({ persona, state });
    SimulationOutput.parse(output);
    buildSimulationOutputSchema(state, persona).parse(output);
    for (const c of output.candidates) expect(validateCandidate(state, persona, c), c.id).toEqual([]);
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

  it("proposeChoices", async () => {
    ChoicesOutput.parse(await ai.proposeChoices({ persona, state, narrative: "..." }));
  });
});
