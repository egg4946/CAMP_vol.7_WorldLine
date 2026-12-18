import { describe, expect, it } from "vitest";
import { appendEvent, applyEffects, applyEvent } from "./apply";
import { candidate, samplePersona, sampleState } from "./fixtures";
import { SimulationOutput, WorldState, type EventCandidate, type EventCategory, type WorldEffect } from "./schema";
import { computeScores, scoreCandidate, seededRng, selectEvent } from "./scoring";
import { validateCandidate } from "./validate";

describe("WorldState の形（行動で未来が変わるターン）", () => {
  it("主人公の数値・信頼・親しさ・保留中の決断・記録の成否を持ち、数値は0〜100の整数", () => {
    const state = WorldState.parse(sampleState());
    expect(Object.keys(state.protagonist.stats).sort()).toEqual(["mastery", "morale", "reputation", "stamina"]);
    expect(state.pendingDecision).toBeNull();
    expect(state.eventHistory.every((e) => e.outcome === null)).toBe(true);
    const broken = sampleState();
    broken.protagonist.stats.stamina = 101;
    expect(WorldState.safeParse(broken).success).toBe(false);
    broken.protagonist.stats.stamina = 50.5;
    expect(WorldState.safeParse(broken).success).toBe(false);
  });

  it("イベント候補は決断の問い（decisionQuestion）を持てる", () => {
    expect(SimulationOutput.safeParse({ candidates: [candidate({ requiresPlayerDecision: true, decisionQuestion: "友人Aに話すか？" })] }).success).toBe(true);
  });
});

describe("validateCandidate", () => {
  it("整合した候補は問題なし", () => {
    expect(validateCandidate(sampleState(), samplePersona(), candidate())).toEqual([]);
  });

  it("決断が必要なのに問い（decisionQuestion）が無い候補は DECISION_QUESTION_MISSING", () => {
    const issues = validateCandidate(sampleState(), samplePersona(), candidate({ requiresPlayerDecision: true, decisionQuestion: null }));
    expect(issues.map((i) => i.code)).toEqual(["DECISION_QUESTION_MISSING"]);
    expect(validateCandidate(sampleState(), samplePersona(), candidate({ requiresPlayerDecision: false, decisionQuestion: null }))).toEqual([]);
    // 空白だけの問いも、問いが無いのと同じ
    for (const blank of [" ", "　\n\t"]) {
      const blankIssues = validateCandidate(sampleState(), samplePersona(), candidate({ requiresPlayerDecision: true, decisionQuestion: blank }));
      expect(blankIssues.map((i) => i.code), JSON.stringify(blank)).toEqual(["DECISION_QUESTION_MISSING"]);
    }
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

describe("validateCandidate：プレイヤーに見える文に内部のID（UUID）が混ざった候補（INTERNAL_ID_IN_TEXT）", () => {
  const uuid = "3f2a9c1e-8b4d-4e2a-9f1c-0a1b2c3d4e5f";
  const codes = (overrides: Partial<EventCandidate>) =>
    validateCandidate(sampleState(), samplePersona(), candidate(overrides)).map((i) => i.code);

  it("タイトル・要約・決断の問いのどれかに標準のハイフン付きUUIDがあれば落とす（大文字も）", () => {
    expect(codes({ description: `${uuid} のことが気になる` })).toContain("INTERNAL_ID_IN_TEXT");
    expect(codes({ title: `秘密 ${uuid.toUpperCase()}` })).toContain("INTERNAL_ID_IN_TEXT");
    expect(codes({ decisionQuestion: `${uuid} を話す？` })).toContain("INTERNAL_ID_IN_TEXT");
  });

  it("ハイフンの無い32桁・ふつうのID・文以外の欄のUUIDは対象外", () => {
    expect(codes({ description: "3f2a9c1e8b4d4e2a9f1c0a1b2c3d4e5f と fact-ability" })).not.toContain("INTERNAL_ID_IN_TEXT");
    expect(codes({ relatedPersonaFactIds: [uuid] })).not.toContain("INTERNAL_ID_IN_TEXT");
    expect(codes({ requiresPlayerDecision: false, decisionQuestion: null })).not.toContain("INTERNAL_ID_IN_TEXT");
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

describe("computeScores（候補の中身から採点する。AIの自己評価は使わない）", () => {
  const score = (overrides: Parameters<typeof candidate>[0], state: WorldState = sampleState(), persona = samplePersona()) =>
    computeScores(candidate(overrides), state, persona);
  const event = (id: string, category: EventCategory): WorldState["eventHistory"][number] => ({
    id,
    turn: 3,
    at: "2026-12-04T12:00:00+09:00",
    title: id,
    summary: id,
    category,
    causeEventIds: [],
    outcome: null,
  });

  describe("主人公らしさ（P）", () => {
    it("本人が確認した人物像を参照すると、未確認のものより高く、参照なしが最も低い", () => {
      const confirmed = score({ relatedPersonaFactIds: ["pf-1"] }).personaRelevance;
      const unconfirmed = score({ relatedPersonaFactIds: ["pf-2"] }).personaRelevance;
      const none = score({ relatedPersonaFactIds: [] }).personaRelevance;
      expect(confirmed).toBeGreaterThan(unconfirmed);
      expect(unconfirmed).toBeGreaterThan(none);
    });

    it("同じ人物像のIDを何度挙げても、1回分しか加点しない", () => {
      expect(score({ relatedPersonaFactIds: ["pf-1", "pf-1"] }).personaRelevance).toBe(score({ relatedPersonaFactIds: ["pf-1"] }).personaRelevance);
    });

    it("主人公の目標に関わる出来事は高い", () => {
      const withGoal = score({ effects: [{ type: "add_goal", goal: "能力の秘密を守る" }] }).personaRelevance;
      expect(withGoal).toBeGreaterThan(score({}).personaRelevance);
    });

    it("ユーザーの好みに合うカテゴリほど高い（現実味が高い人には日常、意外性が高い人には世界の変化）", () => {
      const realist = samplePersona();
      realist.storyPreference = { realism: 100, surprise: 0, conflict: 50 };
      expect(score({ category: "daily" }, sampleState(), realist).personaRelevance).toBeGreaterThan(
        score({ category: "world_change" }, sampleState(), realist).personaRelevance,
      );
      const thrillSeeker = samplePersona();
      thrillSeeker.storyPreference = { realism: 0, surprise: 100, conflict: 50 };
      expect(score({ category: "world_change" }, sampleState(), thrillSeeker).personaRelevance).toBeGreaterThan(
        score({ category: "daily" }, sampleState(), thrillSeeker).personaRelevance,
      );
    });
  });

  describe("因果の自然さ（C）", () => {
    it("原因の参照なし 40 / 直近の出来事が原因 70 / さらに未解決の伏線を進める 90", () => {
      expect(score({ causeEventIds: [] }).causalConsistency).toBe(40);
      expect(score({ causeEventIds: ["ev-1"] }).causalConsistency).toBe(70);
      // ev-2 は未解決の伏線 th-1 の始まり
      expect(score({ causeEventIds: ["ev-2"] }).causalConsistency).toBe(90);
    });

    it("古い出来事が原因なら、直近のものより低い", () => {
      const state = sampleState();
      state.eventHistory.push(event("ev-3", "daily"), event("ev-4", "daily"), event("ev-5", "daily"));
      expect(score({ causeEventIds: ["ev-1"] }, state).causalConsistency).toBe(60);
    });

    it("伏線を解決する出来事は高い", () => {
      const resolves = score({ causeEventIds: ["ev-1"], effects: [{ type: "resolve_thread", threadId: "th-1" }] });
      expect(resolves.causalConsistency).toBe(90);
    });

    it("新しい事実や伏線を一度にいくつも増やすと下がる", () => {
      const fact = (id: string) => ({ type: "add_fact" as const, fact: { id, content: id }, knownByProtagonist: true, characterIds: [] });
      const one = score({ causeEventIds: ["ev-1"], effects: [fact("f-a")] }).causalConsistency;
      const three = score({ causeEventIds: ["ev-1"], effects: [fact("f-a"), fact("f-b"), fact("f-c")] }).causalConsistency;
      expect(one).toBe(70);
      expect(three).toBe(50);
    });
  });

  describe("新鮮さ（N）", () => {
    it("直近5件に同じカテゴリが1件あるごとに15点下がる", () => {
      expect(score({ category: "daily" }).novelty).toBe(70);
      expect(score({ category: "relationship" }).novelty).toBe(55);
    });

    it("新しい事実や伏線を持ち込むと上がる", () => {
      const opens = score({ category: "daily", effects: [{ type: "open_thread", thread: { id: "th-new", description: "謎の手紙" } }] });
      expect(opens.novelty).toBe(80);
    });
  });

  describe("テンポ（T）", () => {
    it("穏やかな出来事が続いたあとは、激しい出来事ほど高い", () => {
      const calm = sampleState();
      calm.eventHistory.push(event("ev-3", "daily"), event("ev-4", "daily"), event("ev-5", "daily"));
      expect(score({ category: "accident", requiresPlayerDecision: false }, calm).pacing).toBe(80);
      expect(score({ category: "daily", requiresPlayerDecision: false }, calm).pacing).toBe(40);
    });

    it("激しい出来事が続いたあとは、穏やかな出来事ほど高い", () => {
      const tense = sampleState();
      tense.eventHistory.push(event("ev-3", "accident"), event("ev-4", "society"), event("ev-5", "world_change"));
      expect(score({ category: "daily", requiresPlayerDecision: false }, tense).pacing).toBe(80);
      expect(score({ category: "accident", requiresPlayerDecision: false }, tense).pacing).toBe(40);
    });

    it("プレイヤーの決断を求める出来事は10点高い", () => {
      expect(score({ requiresPlayerDecision: true }).pacing - score({ requiresPlayerDecision: false }).pacing).toBe(10);
    });
  });

  it("点数は0〜100の整数", () => {
    const fact = (id: string) => ({ type: "add_fact" as const, fact: { id, content: id }, knownByProtagonist: true, characterIds: [] });
    const extreme = score({ relatedPersonaFactIds: [], causeEventIds: [], effects: [fact("a"), fact("b"), fact("c"), fact("d"), fact("e"), fact("f")] });
    for (const value of Object.values(extreme)) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }
  });
});

describe("scoring", () => {
  it("S = 0.35P + 0.30C + 0.20N + 0.15T（P〜T は computeScores の値）", () => {
    const s = computeScores(candidate(), sampleState(), samplePersona());
    expect(scoreCandidate(candidate(), sampleState(), samplePersona())).toBeCloseTo(
      0.35 * s.personaRelevance + 0.3 * s.causalConsistency + 0.2 * s.novelty + 0.15 * s.pacing,
    );
  });

  it("上位K件から重み付きで選び、同じシードなら同じ結果になる", () => {
    const state = sampleState();
    const persona = samplePersona();
    const cands = [
      candidate({ id: "high", category: "protagonist", relatedPersonaFactIds: ["pf-1"], causeEventIds: ["ev-2"], requiresPlayerDecision: true }),
      candidate({ id: "mid", category: "daily", relatedPersonaFactIds: ["pf-2"], causeEventIds: ["ev-1"], requiresPlayerDecision: false }),
      candidate({ id: "low", category: "relationship", relatedPersonaFactIds: [], causeEventIds: [], requiresPlayerDecision: false }),
    ];
    const [high, mid, low] = cands.map((c) => scoreCandidate(c, state, persona));
    expect(high).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(low);

    const picks = new Set<string>();
    const rng = seededRng(42);
    for (let i = 0; i < 200; i++) {
      picks.add(selectEvent(cands, state, persona, { topK: 2, rng })!.candidate.id);
    }
    expect(picks).toEqual(new Set(["high", "mid"]));

    const a = selectEvent(cands, state, persona, { rng: seededRng(7) });
    const b = selectEvent(cands, state, persona, { rng: seededRng(7) });
    expect(a?.candidate.id).toBe(b?.candidate.id);
  });

  it("候補がなければnull", () => {
    expect(selectEvent([], sampleState(), samplePersona())).toBeNull();
  });
});

describe("buildSimulationOutputSchema", () => {
  it("AIの出力には決断の問い（decisionQuestion）の欄があり、検証を通った出力は SimulationOutput を満たす", async () => {
    const { buildSimulationOutputSchema } = await import("./simulation-schema");
    const schema = buildSimulationOutputSchema(sampleState(), samplePersona());
    const output = schema.parse({ candidates: [candidate({ decisionQuestion: "時間停止を使う？" })] });
    expect(output.candidates[0].decisionQuestion).toBe("時間停止を使う？");
    expect(SimulationOutput.safeParse(output).success).toBe(true);
  });

  it("AIに自己採点（scores）を出力させない（採点はプログラムが computeScores で行う）", async () => {
    const { buildSimulationOutputSchema } = await import("./simulation-schema");
    const { z } = await import("zod");
    const json = JSON.stringify(z.toJSONSchema(buildSimulationOutputSchema(sampleState(), samplePersona())));
    expect(json).not.toContain("scores");
    expect(json).not.toContain("personaRelevance");
    expect(SimulationOutput.safeParse({ candidates: [candidate()] }).success).toBe(true);
  });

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

describe("数値を変える効果", () => {
  const AT = "2026-12-06T12:00:00+09:00";
  const stamina = (s: WorldState) => s.protagonist.stats.stamina;
  const trust = (s: WorldState, id: string) => s.characters.find((c) => c.id === id)?.trust;

  it("change_stat は値を足し、0〜100に丸める", () => {
    const state = sampleState();
    state.protagonist.stats.stamina = 50;
    expect(stamina(applyEffects(state, [{ type: "change_stat", stat: "stamina", delta: 10 }], "x"))).toBe(60);
    state.protagonist.stats.stamina = 95;
    expect(stamina(applyEffects(state, [{ type: "change_stat", stat: "stamina", delta: 10 }], "x"))).toBe(100);
    state.protagonist.stats.stamina = 5;
    expect(stamina(applyEffects(state, [{ type: "change_stat", stat: "stamina", delta: -10 }], "x"))).toBe(0);
  });

  it("小数の変化でも、結果は整数になる", () => {
    const next = applyEffects(sampleState(), [{ type: "change_stat", stat: "morale", delta: 2.6 }], "x");
    expect(Number.isInteger(next.protagonist.stats.morale)).toBe(true);
    expect(() => WorldState.parse(next)).not.toThrow();
  });

  it("1つの効果で動く量は15まで", () => {
    const state = sampleState();
    state.protagonist.stats.stamina = 50;
    expect(stamina(applyEffects(state, [{ type: "change_stat", stat: "stamina", delta: 40 }], "x"))).toBe(65);
    expect(stamina(applyEffects(state, [{ type: "change_stat", stat: "stamina", delta: -40 }], "x"))).toBe(35);
  });

  it("同じ対象への変化は合計で15まで", () => {
    const state = sampleState();
    const next = applyEffects(
      state,
      [
        { type: "change_trust", characterId: "npc-prof", delta: 10 },
        { type: "change_trust", characterId: "npc-prof", delta: 10 },
      ],
      "x",
    );
    expect(trust(next, "npc-prof")).toBe(65);
  });

  it("上下限に当たったあとで符号が反転しても、1件の中の実際の変化は開始値から±15まで", () => {
    const state = sampleState();
    const deltas = (ds: number[]) => ds.map((delta) => ({ type: "change_stat" as const, stat: "stamina" as const, delta }));
    state.protagonist.stats.stamina = 95;
    expect(stamina(applyEffects(state, deltas([15, -15, -15]), "x"))).toBe(80);
    state.protagonist.stats.stamina = 5;
    expect(stamina(applyEffects(state, deltas([-15, 15, 15]), "x"))).toBe(20);
    state.protagonist.stats.stamina = 50;
    expect(stamina(applyEffects(state, deltas([10, -20, 15]), "x"))).toBe(60);
  });

  it("change_trust は指定した人物だけを変える", () => {
    const next = applyEffects(sampleState(), [{ type: "change_trust", characterId: "npc-a", delta: -5 }], "x");
    expect(trust(next, "npc-a")).toBe(65);
    expect(trust(next, "npc-prof")).toBe(50);
  });

  it("change_bond はIDの順番が逆でも同じ組を変え、組が無ければ初期値40から作る", () => {
    const state = sampleState();
    const reversed = applyEffects(state, [{ type: "change_bond", characterIds: ["npc-prof", "npc-a"], delta: 5 }], "x");
    expect(reversed.bonds).toEqual([{ characterIds: ["npc-a", "npc-prof"], closeness: 45 }]);

    state.characters.push({ ...state.characters[0], id: "npc-b", name: "友人B" });
    const created = applyEffects(state, [{ type: "change_bond", characterIds: ["npc-b", "npc-a"], delta: 5 }], "x");
    expect(created.bonds).toContainEqual({ characterIds: ["npc-a", "npc-b"], closeness: 45 });
    expect(created.bonds).toHaveLength(2);
  });

  it("ID に区切り文字があっても、別の人物の組には別々の変化上限を使う", () => {
    const state = sampleState();
    const first = ["a", "b|c"] as [string, string];
    const second = ["a|b", "c"] as [string, string];
    for (const id of [...first, ...second]) state.characters.push({ ...state.characters[0], id });
    state.bonds = [
      { characterIds: first, closeness: 80 },
      { characterIds: second, closeness: 30 },
    ];
    const next = applyEffects(state, [
      { type: "change_bond", characterIds: first, delta: 15 },
      { type: "change_bond", characterIds: second, delta: 15 },
    ], "x");
    expect(next.bonds.map((bond) => bond.closeness)).toEqual([95, 45]);
  });

  it("applyEffects はターン・日付・履歴を変えない。元の状態も変えない", () => {
    const state = sampleState();
    const next = applyEffects(state, [{ type: "change_stat", stat: "stamina", delta: 5 }], "x");
    expect(next.turn).toBe(state.turn);
    expect(next.currentDate).toBe(state.currentDate);
    expect(next.eventHistory).toEqual(state.eventHistory);
    expect(stamina(state)).toBe(60);
  });

  it("applyEffects の open_thread は、渡した出来事のIDを起点にする", () => {
    const next = applyEffects(sampleState(), [{ type: "open_thread", thread: { id: "th-2", description: "謎" } }], "ev-9");
    expect(next.threads.at(-1)).toEqual({ id: "th-2", description: "謎", originEventId: "ev-9", resolved: false });
  });

  it("appendEvent は履歴に記録を足すだけで、ターンと日付は変えない", () => {
    const state = sampleState();
    const record = { id: "action-t3", turn: 3, at: AT, title: "話す", summary: "友人Aと話した", category: "relationship" as const, causeEventIds: [], outcome: "success" as const };
    const next = appendEvent(state, record);
    expect(next.eventHistory.at(-1)).toEqual(record);
    expect(next.turn).toBe(state.turn);
    expect(next.currentDate).toBe(state.currentDate);
    expect(state.eventHistory).toHaveLength(2);
  });

  it("applyEvent は今までどおりターンを1進め、数値を変える効果も適用し、記録の outcome は null", () => {
    const next = applyEvent(
      sampleState(),
      candidate({ id: "ev-3", effects: [{ type: "change_stat", stat: "morale", delta: 40 }] }),
      AT,
    );
    expect(next.turn).toBe(3);
    expect(next.currentDate).toBe(AT);
    expect(next.protagonist.stats.morale).toBe(70);
    expect(next.eventHistory.at(-1)?.outcome).toBeNull();
  });

  it("validateCandidate：存在しない人物の change_trust / change_bond は UNKNOWN_CHARACTER", () => {
    const codes = (effects: WorldEffect[]) =>
      validateCandidate(sampleState(), samplePersona(), candidate({ effects })).map((i) => i.code);
    expect(codes([{ type: "change_trust", characterId: "ghost", delta: 5 }])).toEqual(["UNKNOWN_CHARACTER"]);
    expect(codes([{ type: "change_bond", characterIds: ["npc-a", "ghost"], delta: 5 }])).toEqual(["UNKNOWN_CHARACTER"]);
    expect(codes([{ type: "change_bond", characterIds: ["npc-a", "npc-prof"], delta: 5 }])).toEqual([]);
    expect(codes([{ type: "change_stat", stat: "mastery", delta: 5 }])).toEqual([]);
  });
});

describe("タネつきの出来事（buildSimulationOutputSchema・validateCandidate）", () => {
  const seed = { category: "relationship" as const, characterIds: ["npc-a"], threadId: "th-1", causeEventIds: ["ev-2"], withoutProtagonist: false };
  const ok = () => candidate({ id: "ev-3", category: "relationship", involvedCharacterIds: ["npc-a"], effects: [{ type: "change_trust", characterId: "npc-a", delta: 3 }] });

  it("seed があると、別のカテゴリ・3件以上の候補・タネ以外の人物を対象にした効果や知識の条件を受け付けない", async () => {
    const { buildSimulationOutputSchema } = await import("./simulation-schema");
    const schema = buildSimulationOutputSchema(sampleState(), samplePersona(), { seed });
    expect(schema.safeParse({ candidates: [ok()] }).success).toBe(true);
    expect(schema.safeParse({ candidates: [ok(), { ...ok(), id: "ev-4" }] }).success).toBe(true);
    expect(schema.safeParse({ candidates: [ok(), ok(), ok()] }).success).toBe(false);
    expect(schema.safeParse({ candidates: [{ ...ok(), category: "daily" }] }).success).toBe(false);
    expect(schema.safeParse({ candidates: [{ ...ok(), involvedCharacterIds: ["npc-prof"] }] }).success).toBe(false);
    expect(schema.safeParse({ candidates: [{ ...ok(), effects: [{ type: "change_trust", characterId: "npc-prof", delta: 3 }] }] }).success).toBe(false);
    expect(schema.safeParse({ candidates: [{ ...ok(), effects: [{ type: "add_memory", characterId: "npc-prof", memory: "x" }] }] }).success).toBe(false);
    expect(schema.safeParse({ candidates: [{ ...ok(), requiredKnowledge: [{ characterId: "npc-prof", factId: "fact-ability" }] }] }).success).toBe(false);
  });

  it("seed があると、resolve_thread はタネの伏線だけ。数値を変える効果は使える", async () => {
    const { buildSimulationOutputSchema } = await import("./simulation-schema");
    const s = sampleState();
    s.threads.push({ id: "th-2", description: "別の伏線", originEventId: "ev-1", resolved: false });
    const schema = buildSimulationOutputSchema(s, samplePersona(), { seed });
    expect(schema.safeParse({ candidates: [{ ...ok(), effects: [{ type: "resolve_thread", threadId: "th-1" }] }] }).success).toBe(true);
    expect(schema.safeParse({ candidates: [{ ...ok(), effects: [{ type: "resolve_thread", threadId: "th-2" }] }] }).success).toBe(false);
    expect(schema.safeParse({ candidates: [{ ...ok(), effects: [{ type: "change_stat", stat: "morale", delta: -5 }] }] }).success).toBe(true);
  });

  it("友人同士のタネなら、2人の親しさを変えられる", async () => {
    const { buildSimulationOutputSchema } = await import("./simulation-schema");
    const pair = { ...seed, characterIds: ["npc-a", "npc-prof"], withoutProtagonist: true };
    const schema = buildSimulationOutputSchema(sampleState(), samplePersona(), { seed: pair });
    // 主人公のいない場面なので、決断は求めない
    const bond = { ...ok(), requiresPlayerDecision: false, decisionQuestion: null, involvedCharacterIds: ["npc-a", "npc-prof"], effects: [{ type: "change_bond", characterIds: ["npc-a", "npc-prof"], delta: 4 }] };
    const parsed = schema.parse({ candidates: [bond] });
    expect(SimulationOutput.safeParse(parsed).success).toBe(true);
    expect(schema.safeParse({ candidates: [{ ...bond, effects: [{ type: "change_bond", characterIds: ["npc-a"], delta: 4 }] }] }).success).toBe(false);
  });

  it("seed が無ければ今と同じく最大6件、数値を変える効果を含められる", async () => {
    const { buildSimulationOutputSchema } = await import("./simulation-schema");
    const schema = buildSimulationOutputSchema(sampleState(), samplePersona());
    const many = Array.from({ length: 6 }, (_, i) => ({ ...ok(), id: `ev-x${i}`, category: "daily" }));
    expect(schema.safeParse({ candidates: many }).success).toBe(true);
    expect(schema.safeParse({ candidates: [...many, { ...ok(), id: "ev-x7" }] }).success).toBe(false);
    expect(schema.safeParse({ candidates: [{ ...ok(), effects: [{ type: "change_trust", characterId: "npc-prof", delta: 3 }] }] }).success).toBe(true);
  });

  it("validateCandidate(seed つき)：タネ以外の人物への change_trust は OUT_OF_SEED", () => {
    const codes = (c: ReturnType<typeof candidate>) => validateCandidate(sampleState(), samplePersona(), c, { seed }).map((i) => i.code);
    expect(codes(ok())).toEqual([]);
    expect(codes({ ...ok(), effects: [{ type: "change_trust", characterId: "npc-prof", delta: 3 }] })).toEqual(["OUT_OF_SEED"]);
    expect(codes({ ...ok(), involvedCharacterIds: ["npc-prof"] })).toEqual(["OUT_OF_SEED"]);
    expect(codes({ ...ok(), category: "daily" })).toEqual(["OUT_OF_SEED"]);
    expect(validateCandidate(sampleState(), samplePersona(), { ...ok(), involvedCharacterIds: ["npc-prof"] })).toEqual([]);
  });

  it("決断が必要なのに decisionQuestion が null の候補は DECISION_QUESTION_MISSING", () => {
    const codes = validateCandidate(sampleState(), samplePersona(), candidate({ requiresPlayerDecision: true, decisionQuestion: null })).map((i) => i.code);
    expect(codes).toContain("DECISION_QUESTION_MISSING");
  });
});

describe("行動の記録のID（action-）は世界の出来事に使わせない", () => {
  it("action- で始まるIDの候補は RESERVED_EVENT_ID（後のターンの行動の記録と衝突するため）", () => {
    for (const id of ["action-t4", "action-t3", "action-x"]) {
      expect(validateCandidate(sampleState(), samplePersona(), candidate({ id })).map((i) => i.code), id).toContain("RESERVED_EVENT_ID");
    }
    expect(validateCandidate(sampleState(), samplePersona(), candidate({ id: "ev-action" }))).toEqual([]);
  });
});

describe("主人公のいないタネ（withoutProtagonist）", () => {
  it("決断を求める候補は OUT_OF_SEED（主人公がいない場面で時間を止めない）", () => {
    const seed = { category: "relationship" as const, characterIds: ["npc-a", "npc-prof"], threadId: null, causeEventIds: [], withoutProtagonist: true };
    const base = candidate({ id: "ev-3", category: "relationship", involvedCharacterIds: ["npc-a", "npc-prof"] });
    const codes = (c: ReturnType<typeof candidate>) => validateCandidate(sampleState(), samplePersona(), c, { seed }).map((i) => i.code);
    expect(codes({ ...base, requiresPlayerDecision: true, decisionQuestion: "話す？" })).toEqual(["OUT_OF_SEED"]);
    expect(codes({ ...base, requiresPlayerDecision: false, decisionQuestion: null })).toEqual([]);
  });
  it("生成のスキーマも、決断を求める候補を受け付けない", async () => {
    const { buildSimulationOutputSchema } = await import("./simulation-schema");
    const seed = { category: "relationship" as const, characterIds: ["npc-a", "npc-prof"], threadId: null, causeEventIds: [], withoutProtagonist: true };
    const schema = buildSimulationOutputSchema(sampleState(), samplePersona(), { seed });
    const base = candidate({ id: "ev-3", category: "relationship", involvedCharacterIds: ["npc-a", "npc-prof"] });
    expect(schema.safeParse({ candidates: [{ ...base, requiresPlayerDecision: false, decisionQuestion: null }] }).success).toBe(true);
    expect(schema.safeParse({ candidates: [{ ...base, requiresPlayerDecision: true, decisionQuestion: "話す？" }] }).success).toBe(false);
  });
  // 主人公が聞いていない噂を「噂を打ち消す」のような目標にすると、目標から画面と選択肢に漏れる（設計書 2026-12-17）
  it("主人公の目標を変える効果（add_goal・remove_goal）は OUT_OF_SEED。主人公のいるタネなら使える", () => {
    const seed = { category: "relationship" as const, characterIds: ["npc-a", "npc-prof"], threadId: null, causeEventIds: [], withoutProtagonist: true };
    const s = sampleState();
    s.protagonist.currentGoals = ["能力の正体を知る"];
    const base = candidate({ id: "ev-3", category: "relationship", involvedCharacterIds: ["npc-a", "npc-prof"], requiresPlayerDecision: false, decisionQuestion: null });
    const codes = (c: ReturnType<typeof candidate>, withoutProtagonist = true) =>
      validateCandidate(s, samplePersona(), c, { seed: { ...seed, withoutProtagonist } }).map((i) => i.code);
    const addGoal = { ...base, effects: [{ type: "add_goal" as const, goal: "噂を打ち消す" }] };
    const removeGoal = { ...base, effects: [{ type: "remove_goal" as const, goal: "能力の正体を知る" }] };
    expect(codes(addGoal)).toEqual(["OUT_OF_SEED"]);
    expect(codes(removeGoal)).toEqual(["OUT_OF_SEED"]);
    expect(codes(addGoal, false)).toEqual([]);
    expect(codes(removeGoal, false)).toEqual([]);
  });
  it("生成のスキーマも、主人公の目標を変える効果を出させない", async () => {
    const { buildSimulationOutputSchema } = await import("./simulation-schema");
    const seed = { category: "relationship" as const, characterIds: ["npc-a", "npc-prof"], threadId: null, causeEventIds: [], withoutProtagonist: true };
    const s = sampleState();
    s.protagonist.currentGoals = ["能力の正体を知る"];
    const base = candidate({ id: "ev-3", category: "relationship", involvedCharacterIds: ["npc-a", "npc-prof"], requiresPlayerDecision: false, decisionQuestion: null });
    const parses = (effects: unknown[], withoutProtagonist = true) =>
      buildSimulationOutputSchema(s, samplePersona(), { seed: { ...seed, withoutProtagonist } }).safeParse({ candidates: [{ ...base, effects }] }).success;
    expect(parses([{ type: "add_goal", goal: "噂を打ち消す" }])).toBe(false);
    expect(parses([{ type: "remove_goal", goal: "能力の正体を知る" }])).toBe(false);
    expect(parses([{ type: "change_bond", characterIds: ["npc-a", "npc-prof"], delta: 3 }])).toBe(true);
    expect(parses([{ type: "add_goal", goal: "噂を打ち消す" }], false)).toBe(true);
    expect(parses([{ type: "remove_goal", goal: "能力の正体を知る" }], false)).toBe(true);
  });
});

describe("スキーマの大きさ（長いゲームでも増えすぎない）", () => {
  it("causeEventIds に使えるIDは、直近の出来事とタネの原因だけ", async () => {
    const { buildSimulationOutputSchema } = await import("./simulation-schema");
    const s = sampleState();
    for (let i = 3; i <= 40; i++) s.eventHistory.push({ id: `ev-${i}`, turn: i, at: s.currentDate, title: "t", summary: "s", category: "daily", causeEventIds: [], outcome: null });
    const seed = { category: "relationship" as const, characterIds: ["npc-a"], threadId: null, causeEventIds: ["ev-1"], withoutProtagonist: false };
    const schema = buildSimulationOutputSchema(s, samplePersona(), { seed });
    const ok = (causeEventIds: string[]) =>
      schema.safeParse({ candidates: [{ ...candidate({ id: "ev-x", category: "relationship", involvedCharacterIds: ["npc-a"], requiresPlayerDecision: false, decisionQuestion: null }), causeEventIds }] }).success;
    expect(ok(["ev-40"])).toBe(true);
    expect(ok(["ev-1"])).toBe(true);
    expect(ok(["ev-10"])).toBe(false);
    const { z } = await import("zod");
    const json = JSON.stringify(z.toJSONSchema(schema));
    expect(json).not.toContain('"ev-10"');
  });
});
