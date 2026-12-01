import { describe, expect, it } from "vitest";
import { applyEvent } from "./apply";
import { candidate, samplePersona, sampleState } from "./fixtures";
import { SimulationOutput, WorldState } from "./schema";
import { adjustedNovelty, scoreCandidate, seededRng, selectEvent } from "./scoring";
import { validateCandidate } from "./validate";

describe("validateCandidate", () => {
  it("整合した候補は問題なし", () => {
    expect(validateCandidate(sampleState(), samplePersona(), candidate())).toEqual([]);
  });

  it("知る経緯のない事実を前提にした候補を弾く（研究機関が能力を知っている等）", () => {
    const issues = validateCandidate(
      sampleState(),
      samplePersona(),
      candidate({ requiredKnowledge: [{ characterId: "npc-prof", factId: "fact-ability" }] }),
    );
    expect(issues.map((i) => i.code)).toEqual(["KNOWLEDGE_NOT_ESTABLISHED"]);
  });

  it("本人が否定した人物像に基づく候補を弾く", () => {
    const issues = validateCandidate(sampleState(), samplePersona(), candidate({ relatedPersonaFactIds: ["pf-3"] }));
    expect(issues.map((i) => i.code)).toEqual(["REJECTED_PERSONA_FACT"]);
  });

  it("存在しない原因・人物・伏線や、所持金のマイナスを弾く", () => {
    const issues = validateCandidate(
      sampleState(),
      samplePersona(),
      candidate({
        causeEventIds: ["ev-999"],
        involvedCharacterIds: ["npc-x"],
        effects: [
          { type: "resolve_thread", threadId: "th-999" },
          { type: "change_money", delta: -100000 },
        ],
      }),
    );
    expect(issues.map((i) => i.code)).toEqual([
      "UNKNOWN_CAUSE_EVENT",
      "UNKNOWN_CHARACTER",
      "UNKNOWN_THREAD",
      "NEGATIVE_MONEY",
    ]);
  });
});

describe("validateCandidate：IDの重複（同じ候補の中も含む）", () => {
  const codes = (c: Parameters<typeof candidate>[0]) =>
    validateCandidate(sampleState(), samplePersona(), candidate(c)).map((i) => i.code);

  it("履歴にあるイベントIDを再利用できない", () => {
    expect(codes({ id: "ev-1" })).toEqual(["DUPLICATE_EVENT_ID"]);
  });

  it("同じ候補の中で同じ事実を2回追加できない", () => {
    const add = { type: "add_fact" as const, fact: { id: "f-new", content: "x" }, knownByProtagonist: true, characterIds: [] };
    expect(codes({ effects: [add, add] })).toEqual(["DUPLICATE_FACT"]);
  });

  it("既存または同じ候補内の伏線IDで伏線を開けない", () => {
    expect(codes({ effects: [{ type: "open_thread", thread: { id: "th-1", description: "x" } }] })).toEqual(["DUPLICATE_THREAD"]);
    const open = { type: "open_thread" as const, thread: { id: "th-new", description: "x" } };
    expect(codes({ effects: [open, open] })).toEqual(["DUPLICATE_THREAD"]);
  });

  it("同じ伏線を2回解決できない", () => {
    const resolve = { type: "resolve_thread" as const, threadId: "th-1" };
    expect(codes({ effects: [resolve, resolve] })).toEqual(["THREAD_ALREADY_RESOLVED"]);
  });

  it("同じ候補の中で追加した事実は、後の効果から参照できる（適用順と一致）", () => {
    expect(
      codes({
        effects: [
          { type: "add_fact", fact: { id: "f-new", content: "x" }, knownByProtagonist: true, characterIds: [] },
          { type: "reveal_fact", factId: "f-new", characterIds: ["npc-a"] },
        ],
      }),
    ).toEqual([]);
  });
});

describe("applyEvent", () => {
  it("効果を適用し、履歴とターンを進める。元の状態は変えない", () => {
    const state = sampleState();
    const next = applyEvent(
      state,
      candidate({
        id: "ev-3",
        causeEventIds: ["ev-2"],
        effects: [
          { type: "reveal_fact", factId: "fact-ability", characterIds: ["npc-a"] },
          { type: "resolve_thread", threadId: "th-1" },
          { type: "change_money", delta: -3000 },
        ],
      }),
      "2026-12-06T12:00:00+09:00",
    );

    expect(next.turn).toBe(3);
    expect(next.characters.find((c) => c.id === "npc-a")?.knownFactIds).toContain("fact-ability");
    expect(next.threads[0].resolved).toBe(true);
    expect(next.protagonist.money).toBe(47000);
    expect(next.eventHistory.at(-1)?.id).toBe("ev-3");
    expect(() => WorldState.parse(next)).not.toThrow();

    expect(state.turn).toBe(2);
    expect(state.characters[0].knownFactIds).toEqual([]);
  });
});

describe("scoring", () => {
  it("直近に同じカテゴリが続くと新鮮さが下がる", () => {
    const state = sampleState();
    expect(adjustedNovelty(candidate({ category: "daily" }), state.eventHistory)).toBe(70);
    expect(adjustedNovelty(candidate({ category: "relationship" }), state.eventHistory)).toBe(55);
  });

  it("S = 0.35P + 0.30C + 0.20N + 0.15T", () => {
    const score = scoreCandidate(candidate(), sampleState());
    expect(score).toBeCloseTo(0.35 * 90 + 0.3 * 85 + 0.2 * 70 + 0.15 * 80);
  });

  it("上位K件から重み付きで選び、同じシードなら同じ結果になる", () => {
    const state = sampleState();
    const cands = [
      candidate({ id: "high", scores: { personaRelevance: 95, causalConsistency: 95, novelty: 90, pacing: 90 } }),
      candidate({ id: "mid", scores: { personaRelevance: 80, causalConsistency: 80, novelty: 70, pacing: 70 } }),
      candidate({ id: "low", scores: { personaRelevance: 10, causalConsistency: 10, novelty: 10, pacing: 10 } }),
    ];
    const picks = new Set<string>();
    const rng = seededRng(42);
    for (let i = 0; i < 200; i++) {
      picks.add(selectEvent(cands, state, { topK: 2, rng })!.candidate.id);
    }
    expect(picks).toEqual(new Set(["high", "mid"]));

    const a = selectEvent(cands, state, { rng: seededRng(7) });
    const b = selectEvent(cands, state, { rng: seededRng(7) });
    expect(a?.candidate.id).toBe(b?.candidate.id);
  });

  it("候補がなければnull", () => {
    expect(selectEvent([], sampleState())).toBeNull();
  });
});

describe("buildSimulationOutputSchema", () => {
  it("ID欄は実在するIDしか受け付けない", async () => {
    const { buildSimulationOutputSchema } = await import("./simulation-schema");
    const schema = buildSimulationOutputSchema(sampleState(), samplePersona());
    const ok = { candidates: [candidate({ causeEventIds: ["ev-2"] })] };
    expect(schema.safeParse(ok).success).toBe(true);
    expect(schema.safeParse({ candidates: [candidate({ involvedCharacterIds: ["npc-x"] })] }).success).toBe(false);
    // 本人が否定した人物像（pf-3）は選択肢に含まれない
    expect(schema.safeParse({ candidates: [candidate({ relatedPersonaFactIds: ["pf-3"] })] }).success).toBe(false);
    expect(
      schema.safeParse({ candidates: [candidate({ effects: [{ type: "reveal_fact", factId: "fact-new", characterIds: [] }] })] })
        .success,
    ).toBe(false);
  });
});

describe("SimulationOutput schema", () => {
  it("LLMへ渡すJSON Schemaに変換できる", async () => {
    const { z } = await import("zod");
    const json = z.toJSONSchema(SimulationOutput) as { type: string; properties: Record<string, unknown> };
    expect(json.type).toBe("object");
    expect(json.properties).toHaveProperty("candidates");
  });
});
