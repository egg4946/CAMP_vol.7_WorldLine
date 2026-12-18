import { describe, expect, it } from "vitest";
import { applyCastChanges, buildCastChangeSchema, leavableCharacterIds, MAX_CHARACTERS_TO_ADD, type CastChange } from "./cast";
import { sampleState } from "./fixtures";
import { initialTrust } from "./relations";
import type { Character, WorldState } from "./schema";

const NARRATIVE = "あなたは隣の席の学生に声をかけた。「ノート、見せてもらえる？」と黒田は笑った。\n\n友人Aは来月、転校することになったと打ち明けた。";

function joined(overrides: Partial<CastChange["joined"][number]> = {}): CastChange["joined"][number] {
  return { name: "黒田", role: "同じ講義の学生", relationship: "講義で知り合った", goals: ["単位を取りたい"], evidence: "と黒田は笑った", ...overrides };
}

function apply(output: Partial<CastChange>, options: { state?: WorldState; narrative?: string; worldEventText?: string | null; protectedIds?: string[] } = {}) {
  return applyCastChanges(
    options.state ?? sampleState(),
    { joined: [], left: [], ...output },
    { narrative: options.narrative ?? NARRATIVE, worldEventText: options.worldEventText ?? null, turn: 3, protectedIds: options.protectedIds ?? [] },
  );
}

function registered(id: string, name: string): Character {
  return { ...sampleState().characters[0], id, name, registeredPersonId: id.replace(/^p-/, "") };
}

function stateWith(count: number): WorldState {
  const s = sampleState();
  while (s.characters.length < count) s.characters.push({ ...s.characters[0], id: `ai-${s.characters.length}`, name: `人物${s.characters.length}` });
  return s;
}

describe("applyCastChanges：加入", () => {
  it("引用が本文にあり、引用に名前が入っていれば、プログラムが決めた初期値で加える", () => {
    const next = apply({ joined: [joined()] });
    const added = next.characters.at(-1);
    expect(added).toEqual({
      id: "n-t3-1",
      name: "黒田",
      role: "同じ講義の学生",
      goals: ["単位を取りたい"],
      knownFactIds: [],
      memories: [],
      relationship: { description: "講義で知り合った", recentChanges: [] },
      trust: initialTrust(null),
      registeredPersonId: null,
    });
  });

  it("引用の空白・改行の違いは無視して照合する", () => {
    expect(apply({ joined: [joined({ evidence: "と 黒田は\n笑った" })] }).characters).toHaveLength(3);
  });

  it("引用が本文に無ければ加えない（AIの作り話を入れない）", () => {
    expect(apply({ joined: [joined({ evidence: "黒田と一緒に帰った" })] }).characters).toHaveLength(2);
  });

  it("引用に名前が入っていなければ加えない", () => {
    expect(apply({ joined: [joined({ evidence: "あなたは隣の席の学生に声をかけた" })] }).characters).toHaveLength(2);
  });

  it("「相手」「その人」「彼」のような代名詞は、名前として加えない", () => {
    const narrative = "あなたは隣の席の学生に声をかけた。相手は目を丸くした。その人は笑い、彼女はノートを閉じた。";
    for (const name of ["相手", "その人", "彼女"]) {
      expect(apply({ joined: [joined({ name, evidence: narrative.slice(0, 40) })] }, { narrative }).characters).toHaveLength(2);
    }
  });

  it("今の登場人物と同じ名前は加えない（同じ応答の中の重複も1人にする）", () => {
    expect(apply({ joined: [joined({ name: "友人A", evidence: "友人Aは来月" })] }).characters).toHaveLength(2);
    expect(apply({ joined: [joined(), joined()] }).characters).toHaveLength(3);
  });

  it(`今の登場人物が ${MAX_CHARACTERS_TO_ADD} 人以上なら加えない（最初から9人いても壊れない）`, () => {
    expect(apply({ joined: [joined()] }, { state: stateWith(MAX_CHARACTERS_TO_ADD - 1) }).characters).toHaveLength(MAX_CHARACTERS_TO_ADD);
    expect(apply({ joined: [joined()] }, { state: stateWith(MAX_CHARACTERS_TO_ADD) }).characters).toHaveLength(MAX_CHARACTERS_TO_ADD);
    expect(apply({ joined: [joined()] }, { state: stateWith(9) }).characters).toHaveLength(9);
  });

  it("ID は使われていない n-t<ターン>-<番号> にする", () => {
    const s = sampleState();
    s.characters.push({ ...s.characters[0], id: "n-t3-1", name: "白石" });
    const next = apply({ joined: [joined(), joined({ name: "隣の席の学生", evidence: "あなたは隣の席の学生に声をかけた" })] }, { state: s });
    expect(next.characters.map((c) => c.id)).toEqual(["npc-a", "npc-prof", "n-t3-1", "n-t3-2", "n-t3-3"]);
  });

  it("元の状態は書き換えない", () => {
    const s = sampleState();
    apply({ joined: [joined()] }, { state: s });
    expect(s.characters).toHaveLength(2);
  });
});

describe("applyCastChanges：退場", () => {
  it("引用が本文にあれば、AIの人物を外し、その人を含む親しさも外す（出来事の履歴は残す）", () => {
    const next = apply({ left: [{ characterId: "npc-a", evidence: "友人Aは来月、転校することになった" }] });
    expect(next.characters.map((c) => c.id)).toEqual(["npc-prof"]);
    expect(next.bonds).toEqual([]);
    expect(next.eventHistory).toEqual(sampleState().eventHistory);
  });

  it("引用に対象者の名前が入っていなければ外さない（別人の退場を根拠にしない）", () => {
    const next = apply({ left: [{ characterId: "npc-prof", evidence: "友人Aは来月、転校することになった" }] });
    expect(next.characters.map((c) => c.id)).toEqual(["npc-a", "npc-prof"]);
    expect(next.bonds).toHaveLength(1);
  });

  it("引用は世界の出来事の文にあってもよい", () => {
    const next = apply({ left: [{ characterId: "npc-prof", evidence: "先生が大学を辞めた" }] }, { worldEventText: "先生が大学を辞めた" });
    expect(next.characters.map((c) => c.id)).toEqual(["npc-a"]);
  });

  it("引用が本文にも出来事の文にも無ければ外さない", () => {
    expect(apply({ left: [{ characterId: "npc-a", evidence: "友人Aは引っ越した" }] }).characters).toHaveLength(2);
  });

  it("登録した人と、保留中の決断の関係者は外さない", () => {
    const s = sampleState();
    s.characters.push(registered("p-1", "母"));
    const narrative = "母は遠くへ引っ越した。友人Aは来月、転校することになった。";
    const next = apply(
      { left: [{ characterId: "p-1", evidence: "母は遠くへ引っ越した" }, { characterId: "npc-a", evidence: "友人Aは来月、転校することになった" }] },
      { state: s, narrative, protectedIds: ["npc-a"] },
    );
    expect(next.characters.map((c) => c.id)).toEqual(["npc-a", "npc-prof", "p-1"]);
  });

  it("退場で空いた枠に、加入が入る", () => {
    const s = stateWith(MAX_CHARACTERS_TO_ADD);
    const next = apply({ left: [{ characterId: "npc-a", evidence: "友人Aは来月、転校することになった" }], joined: [joined()] }, { state: s });
    expect(next.characters).toHaveLength(MAX_CHARACTERS_TO_ADD);
    expect(next.characters.some((c) => c.name === "黒田")).toBe(true);
    expect(next.characters.some((c) => c.id === "npc-a")).toBe(false);
  });

  it("同じターンに退場した人は、そのターンには加え直さない", () => {
    const narrative = "友人Aは来月、転校することになった。\n\n駅で「元気でな」と友人Aが手を振った。";
    const next = apply(
      { left: [{ characterId: "npc-a", evidence: "友人Aは来月、転校することになった" }], joined: [joined({ name: "友人A", evidence: "と友人Aが手を振った" })] },
      { narrative },
    );
    expect(next.characters.map((c) => c.name)).toEqual(["先生"]);
  });

  it("退場した人と同じ名前の人も、後のターンにまた会えば新しいIDで戻れる", () => {
    const left = apply({ left: [{ characterId: "npc-a", evidence: "友人Aは来月、転校することになった" }] });
    const narrative = "駅で「久しぶり」と友人Aが手を振った。";
    const next = applyCastChanges(left, { joined: [joined({ name: "友人A", evidence: "と友人Aが手を振った" })], left: [] }, { narrative, worldEventText: null, turn: 5, protectedIds: [] });
    expect(next.characters.find((c) => c.name === "友人A")?.id).toBe("n-t5-1");
  });
});

describe("退場の候補とスキーマ", () => {
  it("退場の候補は、AIの人物から保留中の決断の関係者を除いた人", () => {
    const s = sampleState();
    s.characters.push(registered("p-1", "母"));
    expect(leavableCharacterIds(s, ["npc-prof"])).toEqual(["npc-a"]);
  });

  it("left のIDは候補だけ。候補が無ければ left は空だけを許す", () => {
    const schema = buildCastChangeSchema(["npc-a"]);
    expect(schema.safeParse({ joined: [], left: [{ characterId: "npc-a", evidence: "転校した" }] }).success).toBe(true);
    expect(schema.safeParse({ joined: [], left: [{ characterId: "npc-prof", evidence: "転校した" }] }).success).toBe(false);
    const none = buildCastChangeSchema([]);
    expect(none.safeParse({ joined: [], left: [] }).success).toBe(true);
    expect(none.safeParse({ joined: [], left: [{ characterId: "npc-a", evidence: "転校した" }] }).success).toBe(false);
  });

  it("件数と文字数の上限を、生成時の説明（description）にも書く（strict では maxItems などが送られないため）", () => {
    const shape = buildCastChangeSchema(["npc-a"]).shape;
    expect(shape.joined.description).toContain("0〜2人");
    const person = shape.joined.element.shape;
    expect(person.name.description).toContain("30字まで");
    expect(person.role.description).toContain("50字まで");
    expect(person.relationship.description).toContain("100字まで");
    expect(person.goals.description).toContain("0〜2件、各100字まで");
    expect(person.evidence.description).toContain("60字まで");
    expect(shape.left.description).toContain("候補の人数まで");
  });

  it("加入は2人まで、引用は60字まで", () => {
    const schema = buildCastChangeSchema([]);
    expect(schema.safeParse({ joined: [joined(), joined(), joined()], left: [] }).success).toBe(false);
    expect(schema.safeParse({ joined: [joined({ evidence: "あ".repeat(61) })], left: [] }).success).toBe(false);
  });
});
