import { describe, expect, it } from "vitest";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { buildSimulationPrompt } from "./prompts";

describe("buildSimulationPrompt", () => {
  it("世界の状態は字下げなしのJSONで送る（空白や改行もトークンを使うため）", () => {
    const { user } = buildSimulationPrompt(sampleState(), samplePersona());
    const json = user.split("\n")[1];
    expect(() => JSON.parse(json)).not.toThrow();
    expect(json).not.toMatch(/\n|": /);
  });

  it("システムプロンプトは世界の状態によらず同じ（キャッシュに乗せるため）", () => {
    const later = sampleState();
    later.turn = 9;
    later.eventHistory = [];
    expect(buildSimulationPrompt(later, samplePersona()).system).toBe(buildSimulationPrompt(sampleState(), samplePersona()).system);
  });

  it("本人が否定した人物像は、IDや内容を候補に使える形では送らない", () => {
    const { user } = buildSimulationPrompt(sampleState(), samplePersona());
    const world = JSON.parse(user.split("\n")[1]);
    expect(world.persona.personaFacts.map((f: { id: string }) => f.id)).not.toContain("pf-3");
  });
});
