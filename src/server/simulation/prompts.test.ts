import { describe, expect, it } from "vitest";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { charactersFromPeople } from "@/lib/engine/relations";
import type { EventCandidate, WorldState } from "@/lib/engine/schema";
import type { WorldEventSeed } from "@/lib/engine/world-events";
import type { NarrateTurnInput } from "@/server/ai/port";
import type { UserPersona } from "@/lib/engine/schema";
import {
  buildCastChangePrompt,
  buildChoicesPrompt,
  buildInitialWorldPrompt,
  buildInterpretActionPrompt,
  buildNarrationPrompt,
  buildPersonaInferencePrompt,
  buildWorldEventPrompt,
  buildWorldSetupPrompt,
} from "./prompts";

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
    worldEventScene: null,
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
  setup: buildWorldSetupPrompt({ persona: samplePersona(), premise: state.premise }),
  initial: buildInitialWorldPrompt({ persona: samplePersona(), title: "10秒の猶予", premise: state.premise, rules: state.rules, startDate: state.currentDate }),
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

describe("buildInterpretActionPrompt：回数・頻度のルールの判定材料（設計書 2026-12-19 試遊2回目 4）", () => {
  it("ユーザー部分に曜日つきの currentDate と abilityLastActivatedAt（日時・null・不明）、システム部分に判断の仕方が入る", () => {
    const s = sampleState();
    s.abilityLastActivatedAt = "2026-12-05T08:00:00+09:00";
    const p = buildInterpretActionPrompt(s, "時間を止める");
    expect(p.user).toContain("12月5日（土）");
    expect(p.user).toContain('"abilityLastActivatedAt":"2026-12-05T08:00:00+09:00"');
    expect(p.system).toContain("回数・頻度のルールは currentDate と abilityLastActivatedAt で判断する。不明なら回数の制限では false にしない");
    s.abilityLastActivatedAt = null;
    expect(buildInterpretActionPrompt(s, "x").user).toContain('"abilityLastActivatedAt":null');
    delete s.abilityLastActivatedAt;
    expect(buildInterpretActionPrompt(s, "x").user).toContain('"abilityLastActivatedAt":"不明"');
    expect(buildInterpretActionPrompt(s, "x").system).toBe(p.system);
  });
});

describe("buildWorldEventPrompt：world_change は能力を発動させない", () => {
  it("システム部分に、発動は主人公の行動だけで、world_change は働き・余波を描く指示がある", () => {
    const { system } = buildWorldEventPrompt({ state: sampleState(), persona: samplePersona(), seed, at: sampleState().currentDate, action });
    expect(system).toContain("world_change でも主人公の能力を新たに発動させない（発動は主人公の行動だけ）。premise の働きが周りや生活に出る場面か、これまでの能力の余波を描く");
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

  it("このターンの行動が世界のルールに反した（抽選しなかった）かを thisTurnAction.ruleViolation で渡す。省略は false（設計書 2026-12-19 試遊の修正 2）", () => {
    const of = (a: typeof action & { ruleViolation?: boolean }) =>
      (jsonOf(buildWorldEventPrompt({ state: sampleState(), persona: samplePersona(), seed, at: sampleState().currentDate, action: a }).user) as {
        thisTurnAction: { ruleViolation: boolean };
      }).thisTurnAction.ruleViolation;
    expect(of(action)).toBe(false);
    expect(of({ ...action, ruleViolation: true })).toBe(true);
    const { system } = buildWorldEventPrompt({ state: sampleState(), persona: samplePersona(), seed, at: sampleState().currentDate, action });
    expect(system).toContain("ruleViolation");
    expect(system).toContain("思わぬ形");
  });

  it("能力の結果への反応を書くのは、seed.reactsToAction が true のときだけ。成否ごとに前提を分ける", () => {
    const s = sampleState();
    const { system } = buildWorldEventPrompt({ state: s, persona: samplePersona(), seed, at: s.currentDate, action });
    expect(system).toContain("seed.reactsToAction が true で thisTurnAction.kind が use_ability");
    expect(system).toContain("seed.reactsToAction が false なら、このターンの行動への反応は書かない");
    expect(system).not.toContain("thisTurnAction.kind が use_ability で ruleViolation が false なら、失敗・一部成功でも能力は働いた");
  });

  it("システム部分に「タイトルと要約は、その場面で描写される内容だけを書き、まだ明かさない秘密は add_fact と open_thread にだけ書く」が入っている", () => {
    const p = buildWorldEventPrompt({ state: sampleState(), persona: samplePersona(), seed, at: sampleState().currentDate, action });
    expect(p.system).toContain("タイトルと要約は、その場面で描写される内容だけを書き、まだ明かさない秘密は add_fact と open_thread にだけ書く");
  });
});

describe("buildNarrationPrompt", () => {
  it("成否と、経過を言葉にしたものを含む。日数の数字と開始・終了の日時は渡さない（AIが換算を誤るため。設計書 2026-12-15 描写の質）", () => {
    const world = jsonOf(buildNarrationPrompt(narration()).user) as Record<string, unknown>;
    expect(JSON.stringify(world)).toContain("success");
    expect(world.elapsed).toBe("1週間");
    for (const key of ["elapsedDays", "from", "to"]) expect(world, key).not.toHaveProperty(key);
  });

  it("行動をした日時とターンの最後の場面の日時を、場面を分けて言葉で渡す（ISO の日時は渡さない）", () => {
    const before = sampleState();
    before.currentDate = "2026-12-05T09:00:00+09:00";
    const after = sampleState();
    after.currentDate = "2026-12-12T18:30:00+09:00";
    const p = buildNarrationPrompt(narration({ before, after }));
    const world = jsonOf(p.user) as Record<string, unknown>;
    expect(world.time).toEqual({ action: "12月5日（土）の朝", end: "12月12日（土）の夕方" });
    expect(p.user).not.toContain(before.currentDate);
    expect(p.user).not.toContain(after.currentDate);
  });

  it("行動が世界のルールに反した（抽選しなかった）かを action.ruleViolation で渡す。省略は false（設計書 2026-12-19 試遊の修正 2）", () => {
    const outcome = { level: "failure" as const, chance: 0.5, effects: [] };
    const of = (ruleViolation?: boolean) =>
      (jsonOf(buildNarrationPrompt(narration({ action: { intent: action.intent, outcome, ...(ruleViolation === undefined ? {} : { ruleViolation }) } })).user) as {
        action: { ruleViolation: boolean };
      }).action.ruleViolation;
    expect(of()).toBe(false);
    expect(of(true)).toBe(true);
  });

  it("主人公のいない出来事のあとは、ターンの終わりをあなたのいる場所に戻して描く（最後の段落はあなたのいる場面）", () => {
    expect(buildNarrationPrompt(narration()).system).toContain(
      "worldEvent.withoutProtagonist が true なら、そのあとの残りの時間とターンの終わりは、あなたのいる場所に戻して描く（最後の段落は、あなたがどこにいるか分かる、あなたのいる場面にする）",
    );
  });

  it("前のターンが主人公のいない場面で終わっていても、そこからは続けない（あなたが最後にいた場所から始める）", () => {
    expect(buildNarrationPrompt(narration()).system).toContain("previousScene のうち、あなたがいない場面からは続けない。あなたが最後にいた場所から始める");
  });

  it("能力を使う行動の描き方は、成否ごとに分けて指示する（成功は思いどおり・一部成功は一部だけ・失敗は思わぬ形）", () => {
    const { system } = buildNarrationPrompt(narration());
    expect(system).toContain("success なら能力は思いどおりに働き、目的を果たす");
    expect(system).toContain("partial なら能力は働くが一部だけ思いどおりで、目的を一部だけ果たす");
    expect(system).toContain("failure なら能力は働くが、思わぬ形・代償・副作用で働き、目的は果たせない");
    expect(system).not.toContain("能力は働くが、思いどおりの形にならない（思わぬ形・代償・副作用で働く）として描く");
  });

  it("能力を使う行動の失敗・一部成功は「思わぬ形で働く」。ルールに反した行動は能力も発動しない、の指示がある", () => {
    const { system } = buildNarrationPrompt(narration());
    expect(system).toContain("use_ability");
    expect(system).toContain("ruleViolation");
    expect(system).toContain("思わぬ形");
  });

  it("前のターンの本文の終わり（場所と状況）を previousScene として渡し、行動の場面をその続きから始めさせる", () => {
    const previous = "2026年12月19日、午前九時。あなたは講義棟に着いた。\n\n花のそばで、あなたは画面を見つめる。";
    const p = buildNarrationPrompt(narration({ previousNarrative: previous }));
    const world = jsonOf(p.user) as Record<string, unknown>;
    expect(world.previousScene).toBe(previous);
    expect(p.system).toContain("previousScene");
  });

  it("前のターンの本文が長ければ、終わりの段落だけを渡す（300字まで）", () => {
    const opening = "講義棟の朝。".repeat(60);
    const ending = "ラウンジのカウンターで、黒田がカップを置いた。";
    const world = jsonOf(buildNarrationPrompt(narration({ previousNarrative: `${opening}\n\n${ending}` })).user) as { previousScene: string };
    expect(world.previousScene).toBe(ending);
    const long = jsonOf(buildNarrationPrompt(narration({ previousNarrative: "あ".repeat(500) })).user) as { previousScene: string };
    expect(long.previousScene).toHaveLength(300);
  });

  it("previousScene の段落は空行で分ける（段落の中の改行で、場所の書かれた行を落とさない）", () => {
    const ending = "あなたは自室に戻った。机の上に鞄を置く。\n「また明日な」";
    const world = jsonOf(buildNarrationPrompt(narration({ previousNarrative: `${"い".repeat(290)}\n\n${ending}` })).user) as { previousScene: string };
    expect(world.previousScene).toBe(ending);
  });

  it("最後の段落だけで長すぎても、段落の最初の文（場所の手がかり）と末尾を残す", () => {
    const paragraph = `あなたは自室に戻った。${"い".repeat(400)}\n「また明日な」`;
    const world = jsonOf(buildNarrationPrompt(narration({ previousNarrative: paragraph })).user) as { previousScene: string };
    expect(world.previousScene.length).toBeLessThanOrEqual(300);
    expect(world.previousScene.startsWith("あなたは自室に戻った。")).toBe(true);
    expect(world.previousScene.endsWith("「また明日な」")).toBe(true);
  });

  it("前のターンの本文が無ければ previousScene は null", () => {
    for (const previousNarrative of [undefined, "", "  \n "]) {
      const world = jsonOf(buildNarrationPrompt(narration({ previousNarrative })).user) as Record<string, unknown>;
      expect(world.previousScene).toBeNull();
    }
  });

  it("経過は選んだ期間ではなく、実際に進んだ日数から作る（決断で途中で止まった場合）", () => {
    const world = jsonOf(buildNarrationPrompt(narration({ elapsedDays: 2.25 })).user) as Record<string, unknown>;
    expect(world.elapsed).toBe("2日と6時間");
  });

  it("数値の変化は、場面で使える短い手がかりにして渡し、数値の名前と「上がった／下がった」は渡さない。変化が0の項目は渡さない", () => {
    const before = sampleState();
    const after = sampleState();
    after.protagonist.stats.morale = before.protagonist.stats.morale + 10;
    after.protagonist.stats.stamina = before.protagonist.stats.stamina - 10;
    after.characters[0].trust = before.characters[0].trust - 5;
    const p = buildNarrationPrompt(
      narration({ before, after, action: { intent: action.intent, outcome: { level: "success", chance: 0.6, effects: [] } } }),
    );
    const world = jsonOf(p.user) as Record<string, unknown>;
    expect(world.protagonistCues).toEqual(["体が重く、疲れが残っている", "気持ちが前向きになっている"]);
    expect(world.attitudeCues).toEqual([{ name: after.characters[0].name, cue: "あなたへの態度が少しよそよそしくなった" }]);
    // 本文に書かせない語は、入力にも渡さない
    for (const word of ["体力", "気力", "信用", "習熟", "信頼", "上がった", "下がった", "statChanges", "trustChanges"]) {
      expect(p.user, word).not.toContain(word);
    }
    expect(p.user).not.toContain("morale");
    expect(p.user).not.toContain("reputation");
  });

  it("このターンで変化が無ければ、手がかりは空", () => {
    const world = jsonOf(buildNarrationPrompt(narration({ before: sampleState(), after: sampleState() })).user) as Record<string, unknown>;
    expect(world.protagonistCues).toEqual([]);
    expect(world.attitudeCues).toEqual([]);
  });

  it("これまでの出来事は、ターン前の履歴の直近3件を古い順に。行動は成否つき、世界の出来事はタイトルと要約だけ（今回の行動・出来事は入れない）", () => {
    const before = sampleState();
    before.eventHistory.push(
      { id: "action-t3", turn: 3, at: before.currentDate, title: "A3", summary: "A3", category: "relationship", causeEventIds: [], outcome: "partial" },
      { id: "ev-5", turn: 3, at: before.currentDate, title: "T5", summary: "S5", category: "daily", causeEventIds: ["ev-2"], outcome: null },
    );
    const after = structuredClone(before);
    after.eventHistory.push(
      { id: "action-t4", turn: 4, at: before.currentDate, title: "THIS_TURN_ACTION", summary: "x", category: "daily", causeEventIds: [], outcome: "success" },
      { id: "ev-6", turn: 4, at: before.currentDate, title: "THIS_TURN_EVENT", summary: "x", category: "daily", causeEventIds: [], outcome: null },
    );
    const world = jsonOf(buildNarrationPrompt(narration({ before, after })).user) as Record<string, unknown>;
    expect(world.recentEvents).toEqual([
      { kind: "world_event", title: "友人の前で使う", summary: "物の位置が変わり友人が首をかしげた" },
      { kind: "action", summary: "A3", level: "partial", levelLabel: "一部成功" },
      { kind: "world_event", title: "T5", summary: "S5" },
    ]);
    expect(JSON.stringify(world.recentEvents)).not.toContain("THIS_TURN");
  });

  it("失敗した行動は、失敗として渡す（打ち明けに失敗したのに、打ち明けたことにされないように）", () => {
    const before = sampleState();
    before.eventHistory.push({
      id: "action-t3",
      turn: 3,
      at: before.currentDate,
      title: "友人Aに能力の秘密を打ち明ける",
      summary: "友人Aに能力の秘密を打ち明ける",
      category: "relationship",
      causeEventIds: [],
      outcome: "failure",
    });
    const p = buildNarrationPrompt(narration({ before, after: structuredClone(before) }));
    const world = jsonOf(p.user) as Record<string, unknown>;
    expect((world.recentEvents as unknown[]).at(-1)).toEqual({
      kind: "action",
      summary: "友人Aに能力の秘密を打ち明ける",
      level: "failure",
      levelLabel: "失敗",
    });
    // 行動の成否のとおりに扱い、世界の出来事は主人公が知っているか分からないものとして扱う指示がある
    expect(p.system).toContain("levelLabel");
    expect(p.system).toContain("world_event");
  });

  it("世界の出来事が主人公のいない場面かは、プログラムが決めた印をそのまま渡す（本文から推測させない）", () => {
    for (const without of [true, false]) {
      const p = buildNarrationPrompt(narration({ worldEvent: worldEvent(), worldEventScene: { at: "2026-12-06T12:00:00+09:00", withoutProtagonist: without } }));
      const world = jsonOf(p.user) as { worldEvent: Record<string, unknown> };
      expect(world.worldEvent.withoutProtagonist).toBe(without);
    }
    expect(buildNarrationPrompt(narration()).system).toContain("worldEvent.withoutProtagonist");
  });

  it("世界の出来事の場面の日時は、ターンの終わりではなく出来事が起きた日時（決断の無い出来事のあとも時間が進むため）", () => {
    const before = sampleState();
    before.currentDate = "2026-12-05T09:00:00+09:00";
    const after = sampleState();
    after.currentDate = "2027-12-05T09:00:00+09:00";
    const at = "2027-01-10T13:00:00+09:00";
    const p = buildNarrationPrompt(
      narration({ before, after, elapsedDays: 365, worldEvent: worldEvent(), worldEventScene: { at, withoutProtagonist: false } }),
    );
    const world = jsonOf(p.user) as { time: unknown; worldEvent: Record<string, unknown> };
    expect(world.worldEvent.time).toBe("1月10日（日）の昼");
    expect(world.time).toEqual({ action: "12月5日（土）の朝", end: "12月5日（日）の朝" });
    expect(p.user).not.toContain(at);
    expect(p.system).toContain("worldEvent.time");
  });

  it("打ち明けた事実は、打ち明けが成功した（reveal_fact の効果がある）ときだけ渡す。一部成功・失敗では null", () => {
    const reveal = { kind: "reveal" as const, targetCharacterId: "npc-a", factId: "fact-ability", approach: "normal" as const, summary: "友人Aに能力の秘密を打ち明ける" };
    const revealedFactOf = (outcome: NarrateTurnInput["action"]["outcome"]) =>
      (jsonOf(buildNarrationPrompt(narration({ action: { intent: reveal, outcome } })).user) as { action: { revealedFact: unknown } }).action.revealedFact;
    expect(
      revealedFactOf({ level: "success", chance: 0.5, effects: [{ type: "reveal_fact", factId: "fact-ability", characterIds: ["npc-a"] }] }),
    ).toBe("主人公は時間を止められる");
    expect(revealedFactOf({ level: "partial", chance: 0.5, effects: [] })).toBeNull();
    expect(revealedFactOf({ level: "failure", chance: 0.5, effects: [] })).toBeNull();
  });

  it("履歴が空なら、これまでの出来事は空", () => {
    const before = sampleState();
    before.eventHistory = [];
    const world = jsonOf(buildNarrationPrompt(narration({ before })).user) as Record<string, unknown>;
    expect(world.recentEvents).toEqual([]);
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
    expect(p.system).toContain("見送った");
  });

  it("保留していた決断が無ければ、決断と「見送った」の指示を含めない（実機で「特に見送ったことはない」と書かれたため）", () => {
    const p = buildNarrationPrompt(narration({ respondedDecision: null }));
    expect(p.system).not.toContain("見送った");
    expect(p.system).not.toContain("respondedDecision");
    expect(p.user).not.toContain("respondedDecision");
  });
});

describe("人物の役目（設計書 2026-12-19 試遊の修正 12）", () => {
  it("描写と世界の出来事の指示に、人物は role の立場・仕事のまま話し、動く、が入っている", () => {
    const rule = "人物は role の立場・仕事のまま話し、動く（ほかの職場・役目の用事を持ち出さない）";
    const s = sampleState();
    expect(buildNarrationPrompt(narration()).system).toContain(rule);
    expect(buildWorldEventPrompt({ state: s, persona: samplePersona(), seed, at: s.currentDate, action }).system).toContain(rule);
  });
});

describe("曜日（設計書 2026-12-19 試遊の修正 10）", () => {
  it("初期の世界には、始まりの日を曜日つきの言葉（startDay）で渡す", () => {
    const p = buildInitialWorldPrompt({ persona: samplePersona(), title: "t", premise: "p", rules: [], startDate: "2026-12-19T09:00:00+09:00" });
    expect((jsonOf(p.user) as Record<string, unknown>).startDay).toBe("12月19日（土）の朝");
  });

  it("描写と初期の世界の指示に、曜日に合わせる（土日に授業・通常の仕事がある前提にしない）が入っている", () => {
    const rule = "日付の曜日に合わせる。土日に授業・通常の仕事がある前提にしない（祝日は考えない）";
    expect(buildNarrationPrompt(narration()).system).toContain(rule);
    expect(buildInitialWorldPrompt({ persona: samplePersona(), title: "t", premise: "p", rules: [], startDate: "2026-12-19T09:00:00+09:00" }).system).toContain(rule);
  });
});

describe("能力を使う選択肢の具体化（設計書 2026-12-19 試遊の修正 4）", () => {
  it("ターン後の選択肢の指示に入っている（最初の選択肢では use_ability を出さないので入れない。設計書 2026-12-19 試遊2回目 4）", () => {
    const rule = "use_ability の選択肢は、何に・どう使うかを label に具体的に書く。能力が言葉・文・投稿などで働くなら、その文面を「」で入れる";
    const initial = buildInitialWorldPrompt({ persona: samplePersona(), title: "t", premise: "p", rules: [], startDate: "2026-12-05T09:00:00+09:00" });
    expect(buildChoicesPrompt({ state: sampleState(), persona: samplePersona(), narrative: "物語" }).system).toContain(rule);
    expect(initial.system).not.toContain(rule);
  });

  it("最初の選択肢は4件で、use_ability を出さず、能力があれば1件は発動しない能力の案", () => {
    const { system } = buildInitialWorldPrompt({ persona: samplePersona(), title: "t", premise: "p", rules: [], startDate: "2026-12-05T09:00:00+09:00" });
    expect(system).toContain("最初の選択肢を4件");
    expect(system).toContain("use_ability は出さない");
    expect(system).toContain("発動を伴わない");
  });
});

describe("buildChoicesPrompt", () => {
  it("選択肢の指示は4件・役割（能力・目標・自由2件）・abilityRule の意味・goals の作り方を含む（設計書 2026-12-19 試遊2回目）", () => {
    const { system } = buildChoicesPrompt({ state: sampleState(), persona: samplePersona(), narrative: "物語" });
    expect(system).toContain("選択肢を4件作る");
    for (const word of ["能力に関わる", "目標を進める", "やらかし", "require", "optional", "forbid", "none", "goals", "40字以内", "unknownToProtagonist"]) expect(system, word).toContain(word);
    expect(system).toContain("ルールに反しない使い方");
    expect(system).not.toContain("選択肢を3件");
  });

  it("ユーザー部分に abilityRule が入る（省略は none）", () => {
    const json = (rule?: "require") => jsonOf(buildChoicesPrompt({ state: sampleState(), persona: samplePersona(), narrative: "物語", ...(rule ? { abilityRule: rule } : {}) }).user) as { abilityRule: string };
    expect(json("require").abilityRule).toBe("require");
    expect(json().abilityRule).toBe("none");
  });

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

/** API（CreatePersonaRequest など）が受け付ける上限いっぱいの人物像 */
const maxPersona = (): UserPersona => ({
  ...samplePersona(),
  occupation: "職".repeat(50),
  interests: Array.from({ length: 10 }, (_, i) => `${i}`.padEnd(30, "趣")),
  values: Array.from({ length: 5 }, (_, i) => `${i}`.padEnd(30, "値")),
  dailyLife: "日".repeat(500),
  people: Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`.padEnd(90, "x"), nickname: "友".repeat(20), relation: "friend" as const, note: "特".repeat(100) })),
});

describe("buildPersonaInferencePrompt", () => {
  it("否定した項目は doNotInfer にだけ入り、身近な人（呼び名・ひとこと）は入らない", () => {
    const p = buildPersonaInferencePrompt(samplePersona());
    const json = jsonOf(p.user) as { doNotInfer: string[]; known: { content: string }[] };
    expect(json.doNotInfer).toEqual(["将来的に起業したい"]);
    expect(JSON.stringify(json.known)).not.toContain("将来的に起業したい");
    for (const word of ["タク", "ミナ", "お調子者", "しっかり者"]) expect(p.user, word).not.toContain(word);
  });

  it("すでにある項目（確認済み・未確認）を known に入れる", () => {
    const json = jsonOf(buildPersonaInferencePrompt(samplePersona()).user) as { known: { content: string }[] };
    expect(json.known.map((f) => f.content)).toEqual(["仲間と何かを作ることが好き", "大きな決断は慎重に行う"]);
  });

  it("システム部分は人物像によらず同じ", () => {
    expect(buildPersonaInferencePrompt(maxPersona()).system).toBe(buildPersonaInferencePrompt(samplePersona()).system);
  });
});

describe("buildWorldSetupPrompt", () => {
  it("premise を含み、身近な人は入らない", () => {
    const p = buildWorldSetupPrompt({ persona: samplePersona(), premise: "明日100億円を手に入れる" });
    expect(p.user).toContain("明日100億円を手に入れる");
    expect(p.user).not.toContain("タク");
  });
});

describe("打ち明ける（reveal）のルール", () => {
  it("読み替えと選択肢のプロンプトに、reveal は相手と事実の両方が必須だと書く（無いとスキーマで弾かれて作り直しになる）", () => {
    const p = prompts();
    for (const prompt of [p.interpret, p.choices]) expect(prompt.system).toContain("reveal は相手と、knownFacts の事実の ID の両方が必須");
  });
});

describe("buildInitialWorldPrompt", () => {
  it("身近な人の登場人物ID（p-p-1）・呼び名・区分の日本語名が入る", () => {
    const p = buildInitialWorldPrompt({ persona: samplePersona(), title: "t", premise: "p", rules: [{ id: "r1", description: "10秒まで" }], startDate: "2026-12-05T09:00:00+09:00" });
    for (const word of ["p-p-1", "タク", "友人", "p-p-2", "ミナ", "同じ学校や職場", "10秒まで", "2026-12-05T09:00:00+09:00"]) expect(p.user, word).toContain(word);
  });
});

describe("上限いっぱいの入力", () => {
  it("buildWorldSetupPrompt・buildInitialWorldPrompt：上限いっぱいの人物像でも作れ、字下げなしのJSONになる", () => {
    const persona = maxPersona();
    const premise = "前".repeat(200);
    for (const p of [
      buildWorldSetupPrompt({ persona, premise }),
      buildInitialWorldPrompt({ persona, title: "t".repeat(50), premise, rules: Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, description: "r".repeat(200) })), startDate: "2026-12-05T09:00:00+09:00" }),
      buildPersonaInferencePrompt(persona),
    ]) {
      expect(() => jsonOf(p.user)).not.toThrow();
    }
  });
});

describe("物語を場面にし、世界が行動に反応する（設計書 2026-12-17）", () => {
  const withPeople = () => {
    const s = sampleState();
    s.characters.push(...charactersFromPeople(samplePersona().people));
    return s;
  };

  it("世界の出来事：反応のタネなら reactsToAction=true と行動のやり方を渡し、反応の書き方（人物なしなら痕跡）の指示がある", () => {
    const reaction: WorldEventSeed = { ...seed, category: "protagonist", threadId: null, characterIds: [], reactsToAction: true };
    const p = buildWorldEventPrompt({ state: sampleState(), persona: samplePersona(), seed: reaction, at: sampleState().currentDate, action });
    const world = jsonOf(p.user) as { seed: { reactsToAction: boolean }; thisTurnAction: { approach: string } };
    expect(world.seed.reactsToAction).toBe(true);
    expect(world.thisTurnAction.approach).toBe("normal");
    expect(p.system).toContain("seed.reactsToAction");
    expect(p.system).toContain("痕跡");
    const plain = jsonOf(buildWorldEventPrompt({ state: sampleState(), persona: samplePersona(), seed, at: sampleState().currentDate, action }).user) as {
      seed: { reactsToAction: boolean };
    };
    expect(plain.seed.reactsToAction).toBe(false);
  });

  it("描写：nearbyPeople は行動にも出来事にも関わらない登録した人だけ・最大2人・目的や記憶を含まない", () => {
    const s = withPeople();
    const registered = s.characters.filter((c) => c.registeredPersonId !== null);
    registered[0].goals = ["SECRET_GOAL"];
    registered[0].memories = ["SECRET_MEMORY"];
    // 3人目の登録した人を足しても、渡すのは2人まで
    s.characters.push({ ...registered[0], id: "npc-third", name: "三人目" });
    const p = buildNarrationPrompt(narration({ before: s, after: s }));
    const world = jsonOf(p.user) as { nearbyPeople: { id: string }[] };
    expect(world.nearbyPeople.length).toBe(2);
    for (const n of world.nearbyPeople) {
      expect(s.characters.find((c) => c.id === n.id)?.registeredPersonId).not.toBeNull();
      expect(n.id).not.toBe("npc-a");
    }
    expect(p.user).not.toContain("SECRET_GOAL");
    expect(p.user).not.toContain("SECRET_MEMORY");
    // 行動の相手（登録した人）なら nearbyPeople に入れない
    const target = registered[1].id;
    const q = buildNarrationPrompt(narration({ before: s, after: s, action: { intent: { ...action.intent, targetCharacterId: target }, outcome: { level: "success", chance: 0.6, effects: [] } } }));
    expect((jsonOf(q.user) as { nearbyPeople: { id: string }[] }).nearbyPeople.map((n) => n.id)).not.toContain(target);
  });

  it("描写：世界の出来事の効果の対象になった人は、involvedCharacterIds が空でも nearbyPeople に入れず、信頼の変化を渡す", () => {
    const before = withPeople();
    const after = withPeople();
    const affected = after.characters.filter((c) => c.registeredPersonId !== null)[0];
    after.characters.find((c) => c.id === affected.id)!.trust = affected.trust - 5;
    const p = buildNarrationPrompt(
      narration({
        before,
        after,
        worldEvent: worldEvent({ involvedCharacterIds: [], effects: [{ type: "change_trust", characterId: affected.id, delta: -5 }] }),
        worldEventScene: { at: after.currentDate, withoutProtagonist: false },
      }),
    );
    const world = jsonOf(p.user) as { nearbyPeople: { id: string }[]; characters: { id: string }[]; attitudeCues: { name: string }[] };
    expect(world.nearbyPeople.map((n) => n.id)).not.toContain(affected.id);
    expect(world.characters.map((c) => c.id)).toContain(affected.id);
    expect(world.attitudeCues.map((t) => t.name)).toContain(affected.name);
  });

  it("描写：場面は確定した日時の順、elapsed はターン全体の経過、記録に無い事実を作らない、数値の名前を書かない、の指示がある", () => {
    const { system } = buildNarrationPrompt(narration());
    expect(system).toContain("確定した日時の順");
    expect(system).toContain("elapsed はこのターン全体の経過");
    expect(system).toContain("nearbyPeople");
    expect(system).toContain("確定した出来事");
    expect(system).toContain("台詞");
    expect(system).not.toContain("最後に次の行動を考えたくなる余白を残す");
  });

  it("選択肢：recentActions は主人公の行動の要約だけ（直近3件）、previousChoiceLabels と unknownToProtagonist を渡す", () => {
    const s = sampleState();
    for (let i = 3; i <= 6; i++) {
      s.eventHistory.push({ id: `action-t${i}`, turn: i, at: s.currentDate, title: `行動${i}`, summary: `行動の要約${i}`, category: "protagonist", causeEventIds: [], outcome: "success" });
      s.eventHistory.push({ id: `ev-w${i}`, turn: i, at: s.currentDate, title: `出来事${i}`, summary: `出来事の要約${i}`, category: "daily", causeEventIds: [], outcome: null });
    }
    const p = buildChoicesPrompt({
      state: s,
      persona: samplePersona(),
      narrative: "物語",
      previousChoiceLabels: ["図書館で暖かく過ごす"],
      unknownToProtagonist: { title: "ふたりの噂話", summary: "タクとミナがあなたの話をした" },
    });
    const world = jsonOf(p.user) as { recentActions: string[]; previousChoiceLabels: string[]; unknownToProtagonist: { title: string } | null };
    expect(world.recentActions).toEqual(["行動の要約4", "行動の要約5", "行動の要約6"]);
    expect(world.previousChoiceLabels).toEqual(["図書館で暖かく過ごす"]);
    expect(world.unknownToProtagonist?.title).toBe("ふたりの噂話");
    const plain = jsonOf(buildChoicesPrompt({ state: sampleState(), persona: samplePersona(), narrative: "物語" }).user) as { previousChoiceLabels: string[]; unknownToProtagonist: unknown };
    expect(plain.previousChoiceLabels).toEqual([]);
    expect(plain.unknownToProtagonist).toBeNull();
  });

  it("選択肢：繰り返さない・主人公の知らないことを前提にしない・やらかし・決断の優先 の指示がある", () => {
    const { system } = buildChoicesPrompt({ state: sampleState(), persona: samplePersona(), narrative: "物語" });
    expect(system).toContain("previousChoiceLabels");
    expect(system).toContain("recentActions");
    expect(system).toContain("unknownToProtagonist");
    expect(system).toContain("やらかし");
    expect(system).toContain("pendingDecision があれば、すべての選択肢をその問いへの答えにする");
    expect(system).toContain("より優先");
  });
});

describe("buildCastChangePrompt（顔ぶれの変化）", () => {
  const narrative = "あなたは隣の席の学生に声をかけた。「ノート、見せてもらえる？」と黒田は笑った。";

  function castPrompt(overrides: Partial<Parameters<typeof buildCastChangePrompt>[0]> = {}) {
    const s = sampleState();
    s.characters.push(...charactersFromPeople(samplePersona().people));
    return buildCastChangePrompt({ state: s, narrative, worldEvent: null, unknownToProtagonist: null, leavableIds: ["npc-a"], ...overrides });
  }

  it("加入は、主人公が実際に会った人だけ（噂・名前だけ・主人公のいない場面の人は入れない）。根拠を引用させる", () => {
    const { system } = castPrompt();
    expect(system).toContain("このターンにあなた（主人公）が実際に会って、話した・やり取りした人だけ");
    expect(system).toContain("噂や話題に出ただけの人、名前だけ出た人、電話やSNSの向こうにいて会っていない人は joined に入れない");
    expect(system).toContain("unknownToProtagonist（主人公のいない場面）にだけ出た人は joined に入れない");
    expect(system).toContain("name は本文での呼び名そのまま。名前が無ければ本文での呼び方（例：隣の席の学生）");
    expect(system).toContain("「相手」「その人」「彼」「彼女」のような代名詞は name にしない");
    expect(system).toContain("evidence は、その人とあなたが会っている本文の一節を、そのまま短く引用する（60字まで）。evidence には name の文字をそのまま含める（name の入らない台詞だけの引用にしない）");
  });

  it("退場は、もう物語に戻らない退場がはっきり書かれた人だけ（その場を離れただけの人は入れない）", () => {
    const { system } = castPrompt();
    expect(system).toContain("left の evidence は、その人の退場が書かれた一節を、そのまま短く引用する（60字まで）。evidence にはその人の name の文字をそのまま含める");
    expect(system).toContain("left に入れた人は、同じターンの joined に入れない");
    expect(system).toContain("もう物語に戻らない退場（引っ越し・転校・転職・関係を断つ など）が narrative か worldEvent にはっきり書かれた人だけ");
    expect(system).toContain("「帰っていった」「席を立った」のように、その場を離れただけの人は left に入れない");
  });

  it("退場の候補だけを leavableCharacters で渡し、今の登場人物の名前・描写・出来事・主人公のいない場面を渡す", () => {
    const absent = { title: "ふたりの密談", summary: "カフェで友人Aと先生が話す" };
    const world = jsonOf(
      castPrompt({ worldEvent: { title: "友人Aの転校", summary: "友人Aが転校を決めた" }, unknownToProtagonist: absent }).user,
    ) as Record<string, unknown>;
    expect(world.leavableCharacters).toEqual([{ id: "npc-a", name: "友人A", role: "同じチームの友人" }]);
    expect(world.characters).toEqual(expect.arrayContaining([{ name: "友人A", role: "同じチームの友人" }, { name: "先生", role: "大学の先生" }]));
    expect(world.narrative).toBe(narrative);
    expect(world.worldEvent).toEqual({ title: "友人Aの転校", summary: "友人Aが転校を決めた" });
    expect(world.unknownToProtagonist).toEqual(absent);
  });

  it("指示文は状態によらず同じ（プロンプトのキャッシュのため）", () => {
    expect(castPrompt().system).toBe(castPrompt({ leavableIds: [], narrative: "別の本文" }).system);
  });
});

describe("描写：行動の相手に初めて会う場面", () => {
  it("相手が登場人物にいない行動では、確定した行動の自然な結果として初めて会う場面を描いてよい（相手が登場人物かを入力で明示する）", () => {
    expect(buildNarrationPrompt(narration()).system).toContain(
      "action.targetIsCharacter が false で、行動に相手がいる（知らない人に話しかける など）なら、確定した行動の自然な結果として、その人に初めて会う場面は描いてよい（新しい出来事や設定を足さない、の例外）",
    );
    const known = jsonOf(buildNarrationPrompt(narration()).user) as { action: { targetIsCharacter: boolean } };
    expect(known.action.targetIsCharacter).toBe(true);
    const base = narration();
    const stranger = jsonOf(
      buildNarrationPrompt({ ...base, action: { ...base.action, intent: { ...base.action.intent, kind: "other", targetCharacterId: null, summary: "隣の席の人に話しかける" } } }).user,
    ) as { action: { targetIsCharacter: boolean } };
    expect(stranger.action.targetIsCharacter).toBe(false);
  });
});

describe("試遊2回目の指示（設計書 2026-12-19 試遊2回目 2・5・6・9・10）", () => {
  const worldEventSystem = () => buildWorldEventPrompt({ state: sampleState(), persona: samplePersona(), seed, at: sampleState().currentDate, action }).system;
  const initialSystem = () => buildInitialWorldPrompt({ persona: samplePersona(), title: "t", premise: "p", rules: [], startDate: "2026-12-19T09:00:00+09:00" }).system;

  it("世界の出来事：カテゴリの意味を渡し、premise 以外の不思議な現象を起こさせない", () => {
    const system = worldEventSystem();
    for (const category of ["protagonist", "world_change", "relationship", "society", "daily", "accident", "past_effect"]) expect(system, category).toContain(category);
    expect(system).toContain("premise が働く、またはその余波");
    expect(system).toContain("premise 以外の不思議な現象は、どのカテゴリでも起こさない");
  });

  it("世界の出来事：recentEvents と同じ物・同じ話題を繰り返さない（伏線を進めるときを除く）", () => {
    expect(worldEventSystem()).toContain("recentEvents と同じ物・同じ話題を繰り返さない");
  });

  it("描写：最後の段落の場所は、曜日・時間帯に自然な場所にする", () => {
    const { system } = buildNarrationPrompt(narration());
    expect(system).toContain("その曜日・時間帯にあなたがいて自然な場所");
    expect(system).toContain("深夜・早朝は原則自宅");
  });

  it("描写：能力を回数や条件の説明つきで呼ばない", () => {
    expect(buildNarrationPrompt(narration()).system).toContain("回数や条件の説明を付けて呼ばない");
  });

  it("初期の世界：能力は15字以内の短い名前にし、回数・条件はルールに書く", () => {
    const system = initialSystem();
    expect(system).toContain("15字以内の短い名前");
    expect(system).toContain("回数・条件は名前に入れない");
  });

  it("初期の世界・顔ぶれの変化：関係の説明に、その時点から数える時間の言葉を書かない", () => {
    const cast = buildCastChangePrompt({ state: sampleState(), narrative: "n", worldEvent: null, unknownToProtagonist: null, leavableIds: [] }).system;
    for (const system of [initialSystem(), cast]) expect(system).toContain("今朝・さっき・昨日");
  });
});

describe("人物像の推測の件数（設計書 2026-12-19 試遊2回目 3）", () => {
  it("known が3件未満なら3件ほどを目安にし、根拠が薄ければ0件でよい", () => {
    const { system } = buildPersonaInferencePrompt(samplePersona());
    expect(system).toContain("known が3件未満なら、3件ほどを目安に");
    expect(system).toContain("0件でよい");
    expect(system).not.toContain("新しく推測できることが無ければ空");
  });
});
