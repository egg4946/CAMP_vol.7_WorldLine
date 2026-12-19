import { describe, expect, it } from "vitest";
import { samplePersona, sampleState } from "./fixtures";
import { charactersFromPeople } from "./relations";
import type { EventCandidate, WorldState } from "./schema";
import { seededRng } from "./scoring";
import { chooseWorldEventSeed, isConspicuous, pickCandidatesDay, pickEventDay, pinCandidatesToSeed, REACTION_EVENT_DAY, shouldTriggerWorldEvent, SINGLE_REGISTERED_CHANCE, type WorldEventSeed } from "./world-events";

/** 身近な人2人（タク・ミナ）を登場人物に加えた状態 */
function stateWithPeople(): WorldState {
  const s = sampleState();
  s.characters.push(...charactersFromPeople(samplePersona().people));
  return s;
}

function rate(state: WorldState, input: Parameters<typeof shouldTriggerWorldEvent>[1], n = 2000): number {
  const rng = seededRng(1);
  let hit = 0;
  for (let i = 0; i < n; i++) if (shouldTriggerWorldEvent(state, input, rng)) hit++;
  return hit / n;
}

describe("shouldTriggerWorldEvent", () => {
  const base = { actionLevel: "partial" as const, actionKind: "talk" as const };

  it("基本の起きやすさは1/2（伏線なし・期間0・目立たない行動。設計書 2026-12-19 試遊の修正 11）", () => {
    const s = sampleState();
    s.threads = [];
    const r = rate(s, { ...base, days: 0 });
    expect(r).toBeGreaterThanOrEqual(0.45);
    expect(r).toBeLessThanOrEqual(0.55);
  });

  it("2000回抽選すると、1日進めたときの割合は0.45〜0.65、1年進めたときはそれより高い", () => {
    const s = sampleState();
    const day = rate(s, { ...base, days: 1 });
    expect(day).toBeGreaterThanOrEqual(0.45);
    expect(day).toBeLessThanOrEqual(0.65);
    expect(rate(s, { ...base, days: 365 })).toBeGreaterThan(day);
  });

  it("古い未解決の伏線があると、無いときより起きやすい", () => {
    const fresh = sampleState();
    const old = sampleState();
    old.turn = 12;
    const none = sampleState();
    none.threads = [];
    none.turn = 12;
    expect(rate(old, { ...base, days: 1 })).toBeGreaterThan(rate(none, { ...base, days: 1 }));
    expect(rate(old, { ...base, days: 1 })).toBeGreaterThan(rate(fresh, { ...base, days: 1 }));
  });

  it("reveal に成功したターンは、失敗したターンより起きにくい", () => {
    const s = sampleState();
    const success = rate(s, { days: 1, actionKind: "reveal", actionLevel: "success" });
    const failure = rate(s, { days: 1, actionKind: "reveal", actionLevel: "failure" });
    expect(success).toBeLessThan(failure);
  });
});

describe("isConspicuous（目立つ行動）", () => {
  it("能力を使う・対立する・大胆なやり方は目立つ。それ以外の慎重・ふつうの行動は目立たない", () => {
    expect(isConspicuous({ kind: "use_ability", approach: "careful" })).toBe(true);
    expect(isConspicuous({ kind: "confront", approach: "normal" })).toBe(true);
    expect(isConspicuous({ kind: "talk", approach: "bold" })).toBe(true);
    expect(isConspicuous({ kind: "talk", approach: "normal" })).toBe(false);
    expect(isConspicuous({ kind: "rest", approach: "careful" })).toBe(false);
  });
});

describe("shouldTriggerWorldEvent（目立つ行動）", () => {
  it("目立つ行動のターンは、同じ条件の目立たない行動より 0.3 ほど起きやすい", () => {
    const s = sampleState();
    const quiet = rate(s, { days: 1, actionKind: "talk", actionLevel: "partial", actionApproach: "normal" });
    const loud = rate(s, { days: 1, actionKind: "talk", actionLevel: "partial", actionApproach: "bold" });
    expect(loud - quiet).toBeGreaterThan(0.22);
    expect(loud - quiet).toBeLessThan(0.38);
  });

  it("対立に成功したターンの −0.15 は残り、+0.3 と合わせてから上限 0.9 で丸める", () => {
    const s = sampleState();
    // 対立は目立つ：基本 1/2 ＋ 1日分 ＋ 0.3 − 0.15
    const success = rate(s, { days: 1, actionKind: "confront", actionLevel: "success", actionApproach: "normal" });
    const failure = rate(s, { days: 1, actionKind: "confront", actionLevel: "failure", actionApproach: "normal" });
    expect(success).toBeLessThan(failure);
    // 1年進めて目立つ行動：上限 0.9 を超えない
    expect(rate(s, { days: 365, actionKind: "use_ability", actionLevel: "failure", actionApproach: "bold" })).toBeLessThanOrEqual(0.93);
  });

  it("やり方を渡さないときは、今までと同じ（ふつう扱い）", () => {
    const s = sampleState();
    expect(rate(s, { days: 1, actionKind: "talk", actionLevel: "partial" })).toBe(rate(s, { days: 1, actionKind: "talk", actionLevel: "partial", actionApproach: "normal" }));
  });
});

describe("chooseWorldEventSeed（行動への反応）", () => {
  const loud = { kind: "use_ability" as const, approach: "bold" as const, targetCharacterId: null };
  const seeds = (s: WorldState, action: Parameters<typeof chooseWorldEventSeed>[4], persona = samplePersona(), n = 400) =>
    Array.from({ length: n }, (_, i) => chooseWorldEventSeed(s, persona, "action-t3", seededRng(i), action));

  it("目立つ行動のあとは、約75%が反応のタネ。反応のタネは主人公起因・伏線なし・原因は今の行動だけ", () => {
    const s = stateWithPeople();
    const all = seeds(s, loud);
    const reactions = all.filter((x) => x.reactsToAction);
    expect(reactions.length / all.length).toBeGreaterThan(0.65);
    expect(reactions.length / all.length).toBeLessThan(0.85);
    for (const r of reactions) {
      expect(r.category).toBe("protagonist");
      expect(r.threadId).toBeNull();
      expect(r.causeEventIds).toEqual(["action-t3"]);
    }
  });

  it("配役：登録した人が2人以上なら、約40%が主人公のいない場での噂（登録した2人）", () => {
    const s = stateWithPeople();
    const registered = new Set(s.characters.filter((c) => c.registeredPersonId !== null).map((c) => c.id));
    const reactions = seeds(s, loud).filter((x) => x.reactsToAction);
    const gossip = reactions.filter((x) => x.withoutProtagonist);
    expect(gossip.length / reactions.length).toBeGreaterThan(0.3);
    expect(gossip.length / reactions.length).toBeLessThan(0.5);
    for (const g of gossip) {
      expect(g.characterIds).toHaveLength(2);
      for (const id of g.characterIds) expect(registered.has(id)).toBe(true);
    }
  });

  it("配役：噂にならなければ、行動の相手がいればその人だけ", () => {
    const s = stateWithPeople();
    const reactions = seeds(s, { ...loud, targetCharacterId: "npc-prof" }).filter((x) => x.reactsToAction && !x.withoutProtagonist);
    expect(reactions.length).toBeGreaterThan(0);
    for (const r of reactions) expect(r.characterIds).toEqual(["npc-prof"]);
  });

  it("配役：相手がいなければ登録した人から1人", () => {
    const s = stateWithPeople();
    const registered = new Set(s.characters.filter((c) => c.registeredPersonId !== null).map((c) => c.id));
    const reactions = seeds(s, loud).filter((x) => x.reactsToAction && !x.withoutProtagonist);
    expect(reactions.length).toBeGreaterThan(0);
    for (const r of reactions) {
      expect(r.characterIds).toHaveLength(1);
      expect(registered.has(r.characterIds[0])).toBe(true);
    }
  });

  it("配役：相手も登録した人もいなければ人物なし（噂にもしない）", () => {
    const s = sampleState();
    const reactions = seeds(s, loud, { ...samplePersona(), people: [] }).filter((x) => x.reactsToAction);
    expect(reactions.length).toBeGreaterThan(0);
    for (const r of reactions) {
      expect(r.characterIds).toEqual([]);
      expect(r.withoutProtagonist).toBe(false);
    }
  });

  it("目立たない行動・行動を渡さないときは、反応のタネにならず、今までと同じタネ", () => {
    const s = stateWithPeople();
    const quiet = { kind: "talk" as const, approach: "normal" as const, targetCharacterId: "npc-a" };
    for (let i = 0; i < 50; i++) {
      const withQuiet = chooseWorldEventSeed(s, samplePersona(), "action-t3", seededRng(i), quiet);
      const without = chooseWorldEventSeed(s, samplePersona(), "action-t3", seededRng(i));
      expect(withQuiet.reactsToAction).toBe(false);
      expect(withQuiet).toEqual(without);
    }
  });
});

describe("REACTION_EVENT_DAY", () => {
  it("反応は行動の6時間後", () => {
    expect(REACTION_EVENT_DAY).toBe(0.25);
  });
});

describe("chooseWorldEventSeed", () => {
  it("登録した人がいれば、選ばれる人物の7割以上が登録した人", () => {
    const s = stateWithPeople();
    const registered = new Set(s.characters.filter((c) => c.registeredPersonId !== null).map((c) => c.id));
    let total = 0;
    let hits = 0;
    for (let seed = 0; seed < 500; seed++) {
      const seedOut = chooseWorldEventSeed(s, samplePersona(), "action-t3", seededRng(seed));
      for (const id of seedOut.characterIds) {
        total++;
        if (registered.has(id)) hits++;
      }
    }
    expect(total).toBeGreaterThan(0);
    expect(hits / total).toBeGreaterThanOrEqual(0.7);
  });

  it("登録した人が2人以上いると withoutProtagonist=true のタネも出る。そのときの人物は登録した2人", () => {
    const s = stateWithPeople();
    const seeds = Array.from({ length: 300 }, (_, i) => chooseWorldEventSeed(s, samplePersona(), "action-t3", seededRng(i)));
    const friends = seeds.filter((x) => x.withoutProtagonist);
    expect(friends.length).toBeGreaterThan(0);
    expect(seeds.some((x) => !x.withoutProtagonist)).toBe(true);
    for (const f of friends) expect(f.characterIds).toHaveLength(2);
  });

  it("登録した人が0人なら、AIが作った人物から選び、withoutProtagonist にしない", () => {
    const s = sampleState();
    const ids = new Set(s.characters.map((c) => c.id));
    for (let seed = 0; seed < 100; seed++) {
      const x = chooseWorldEventSeed(s, { ...samplePersona(), people: [] }, "action-t3", seededRng(seed));
      expect(x.withoutProtagonist).toBe(false);
      for (const id of x.characterIds) expect(ids.has(id)).toBe(true);
    }
  });

  it("causeEventIds に行動の記録のIDを含み、伏線を選んだときはその伏線は未解決のもの", () => {
    const s = stateWithPeople();
    s.threads.push({ id: "th-done", description: "解決済み", originEventId: "ev-1", resolved: true });
    let sawThread = false;
    for (let seed = 0; seed < 100; seed++) {
      const x = chooseWorldEventSeed(s, samplePersona(), "action-t3", seededRng(seed));
      expect(x.causeEventIds).toContain("action-t3");
      if (x.threadId !== null) {
        sawThread = true;
        expect(x.threadId).toBe("th-1");
      }
    }
    expect(sawThread).toBe(true);
  });

  it("同じシードなら同じタネ", () => {
    const s = stateWithPeople();
    expect(chooseWorldEventSeed(s, samplePersona(), "a", seededRng(3))).toEqual(chooseWorldEventSeed(s, samplePersona(), "a", seededRng(3)));
  });
});

describe("pickEventDay", () => {
  it("0〜days の範囲", () => {
    const rng = seededRng(9);
    for (const days of [0, 0.25, 1, 7, 30, 365]) {
      for (let i = 0; i < 50; i++) {
        const d = pickEventDay(days, rng);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(days);
      }
    }
  });
});

describe("pinCandidatesToSeed（タネの決まりを、保存の前にプログラムで固定する）", () => {
  const candidate: EventCandidate = {
    id: "ev-x",
    title: "t",
    description: "d",
    category: "protagonist",
    causeEventIds: ["ev-1"],
    relatedPersonaFactIds: [],
    involvedCharacterIds: [],
    requiredKnowledge: [],
    effects: [
      { type: "add_fact", fact: { id: "fact-x", content: "x" }, knownByProtagonist: true, characterIds: [] },
      { type: "change_stat", stat: "stamina", delta: 3 },
    ],
    requiresPlayerDecision: false,
    decisionQuestion: null,
  };
  const seed = (over: Partial<WorldEventSeed>): WorldEventSeed => ({
    category: "protagonist",
    characterIds: [],
    threadId: null,
    causeEventIds: ["action-t3"],
    withoutProtagonist: false,
    reactsToAction: false,
    ...over,
  });

  it("反応のタネなら、原因を今の行動IDだけにする", () => {
    const [c] = pinCandidatesToSeed([candidate], seed({ reactsToAction: true }), "action-t3");
    expect(c.causeEventIds).toEqual(["action-t3"]);
  });

  it("主人公のいない場面なら（反応でなくても）、新しい事実を主人公が知らないことにする。ほかの効果は変えない", () => {
    const [c] = pinCandidatesToSeed([candidate], seed({ withoutProtagonist: true, category: "relationship" }), "action-t3");
    expect(c.effects[0]).toMatchObject({ type: "add_fact", knownByProtagonist: false });
    expect(c.effects[1]).toEqual(candidate.effects[1]);
    expect(c.causeEventIds).toEqual(["ev-1"]);
  });

  it("どちらでもなければ、そのまま（元の候補も書き換えない）", () => {
    const [c] = pinCandidatesToSeed([candidate], seed({}), "action-t3");
    expect(c).toEqual(candidate);
    pinCandidatesToSeed([candidate], seed({ reactsToAction: true, withoutProtagonist: true }), "action-t3");
    expect(candidate.causeEventIds).toEqual(["ev-1"]);
    expect(candidate.effects[0]).toMatchObject({ knownByProtagonist: true });
  });
});

describe("出来事の時刻は 8〜22時の枠から選ぶ（設計書 2026-12-19 試遊2回目 6）", () => {
  it("開始日時を渡すと、6時間刻みの枠のうち 8〜22時に入るものだけを選ぶ", () => {
    // 15:00 から1日 → 15:00(0), 21:00(0.25), 03:00(0.5), 09:00(0.75), 15:00(1)
    const start = "2026-12-19T15:00:00+09:00";
    const seen = new Set<number>();
    for (let i = 0; i < 200; i++) seen.add(pickEventDay(1, seededRng(i), start));
    expect([...seen].sort()).toEqual([0, 0.25, 0.75, 1]);
  });

  it("夜に数時間進めて枠が無ければ、最初の枠（行動と同じ時刻）にする", () => {
    for (let i = 0; i < 20; i++) expect(pickEventDay(0.25, seededRng(i), "2026-12-19T23:00:00+09:00")).toBe(0);
  });

  it("開始日時を渡さなければ、今までと同じ", () => {
    expect(pickEventDay(1, seededRng(3))).toBe(pickEventDay(1, seededRng(3), undefined));
  });

  it("反応の時刻が夜中になるなら、行動と同じ時刻にする", () => {
    const reaction: WorldEventSeed = { category: "protagonist", characterIds: [], threadId: null, causeEventIds: ["a"], withoutProtagonist: false, reactsToAction: true };
    expect(pickCandidatesDay(reaction, 1, seededRng(1), "2026-12-19T21:00:00+09:00")).toBe(0);
    expect(pickCandidatesDay(reaction, 1, seededRng(1), "2026-12-19T09:00:00+09:00")).toBe(REACTION_EVENT_DAY);
  });
});

describe("配役：身近な人が1人だけのとき（設計書 2026-12-19 試遊2回目 5）", () => {
  /** 身近な人1人（タク）と、AIが作った人物の状態 */
  function stateWithOne(withUnregistered: boolean): WorldState {
    const s = sampleState();
    if (!withUnregistered) s.characters = [];
    s.characters.push(charactersFromPeople(samplePersona().people)[0]);
    return s;
  }
  const quiet = { kind: "talk" as const, targetCharacterId: null, factId: null, approach: "normal" as const, summary: "様子を見る" };

  it("その人が選ばれる確率は 0.5、外れたら登録していない人物だけから選ぶ", () => {
    expect(SINGLE_REGISTERED_CHANCE).toBe(0.5);
    const s = stateWithOne(true);
    const registeredId = s.characters.find((c) => c.registeredPersonId !== null)!.id;
    let registered = 0;
    let others = 0;
    for (let i = 0; i < 400; i++) {
      const seed = chooseWorldEventSeed(s, samplePersona(), "a", seededRng(i), quiet);
      expect(seed.characterIds).toHaveLength(1);
      if (seed.characterIds[0] === registeredId) registered++;
      else others++;
    }
    expect(registered / 400).toBeGreaterThanOrEqual(0.4);
    expect(registered / 400).toBeLessThanOrEqual(0.6);
    expect(others).toBeGreaterThan(0);
  });

  it("登録していない人物がいなければ、外れた回は人物なし", () => {
    const s = stateWithOne(false);
    const counts = { one: 0, none: 0 };
    for (let i = 0; i < 200; i++) {
      const seed = chooseWorldEventSeed(s, samplePersona(), "a", seededRng(i), quiet);
      if (seed.characterIds.length === 0) counts.none++;
      else counts.one++;
    }
    expect(counts.one).toBeGreaterThan(0);
    expect(counts.none).toBeGreaterThan(0);
  });
});

describe("chooseWorldEventSeed（カテゴリの指定。設計書 2026-12-19 試遊2回目 4）", () => {
  it("category を指定すると、目立つ行動のあとでも反応のタネにせず、そのカテゴリにする", () => {
    const s = sampleState();
    s.characters.push(...charactersFromPeople(samplePersona().people));
    const bold = { kind: "use_ability", approach: "bold", targetCharacterId: null } as const;
    for (let i = 0; i < 100; i++) {
      const seed = chooseWorldEventSeed(s, samplePersona(), "action-t3", seededRng(i), bold, { category: "world_change" });
      expect(seed.category, String(i)).toBe("world_change");
      expect(seed.reactsToAction, String(i)).toBe(false);
    }
  });
});
