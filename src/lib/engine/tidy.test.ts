import { describe, expect, it } from "vitest";
import { applyEffects } from "./apply";
import { candidate, samplePersona, sampleState } from "./fixtures";
import type { ActionKind, Choice, WorldEffect } from "./schema";
import { collapseRepeatedParagraphs, splitParagraphs, tidyChoiceLabels, tidyEventCandidates, tidyGoals } from "./tidy";
import { validateCandidate } from "./validate";

const threadIds = (effects: WorldEffect[]) => effects.map((e) => (e.type === "open_thread" ? e.thread.id : null));
const factIds = (effects: WorldEffect[]) => effects.map((e) => (e.type === "add_fact" ? e.fact.id : null));

describe("tidyEventCandidates", () => {
  it("衝突していないIDはそのまま", () => {
    const c = candidate({ id: "ev-new", effects: [{ type: "open_thread", thread: { id: "th-new", description: "x" } }] });
    expect(tidyEventCandidates(sampleState(), [c], 3)).toEqual([c]);
  });

  it("予約ID・履歴にあるID・同じ回の前の候補と同じIDは ev-t{turn}-{n} に付け替える", () => {
    const out = tidyEventCandidates(
      sampleState(),
      [candidate({ id: "action-t3" }), candidate({ id: "ev-2" }), candidate({ id: "ev-x" }), candidate({ id: "ev-x" })],
      3,
    );
    expect(out.map((c) => c.id)).toEqual(["ev-t3-1", "ev-t3-2", "ev-x", "ev-t3-3"]);
  });

  it("付け替え先を決める前に、衝突していない元のIDを予約する（後ろの有効なIDを奪わない）", () => {
    const out = tidyEventCandidates(sampleState(), [candidate({ id: "action-t3" }), candidate({ id: "ev-t3-1" })], 3);
    expect(out.map((c) => c.id)).toEqual(["ev-t3-2", "ev-t3-1"]);
    const [c] = tidyEventCandidates(
      sampleState(),
      [
        candidate({
          effects: [
            { type: "open_thread", thread: { id: "th-1", description: "a" } },
            { type: "open_thread", thread: { id: "th-t3-1", description: "b" } },
          ],
        }),
      ],
      3,
    );
    expect(threadIds(c.effects)).toEqual(["th-t3-2", "th-t3-1"]);
  });

  it("付け替え先が埋まっていれば番号を進める", () => {
    const s = sampleState();
    s.eventHistory.push({ ...s.eventHistory[0], id: "ev-t3-1" });
    expect(tidyEventCandidates(s, [candidate({ id: "action-t3" })], 3)[0].id).toBe("ev-t3-2");
  });

  it("既存の伏線と同じIDの新しい伏線を付け替えても、resolve_thread は元の伏線を指し、検証を通る", () => {
    const s = sampleState(); // th-1 が未解決
    const [c] = tidyEventCandidates(
      s,
      [
        candidate({
          effects: [
            { type: "open_thread", thread: { id: "th-1", description: "新しい謎" } },
            { type: "resolve_thread", threadId: "th-1" },
          ],
        }),
      ],
      3,
    );
    expect(c.effects).toEqual([
      { type: "open_thread", thread: { id: "th-t3-1", description: "新しい謎" } },
      { type: "resolve_thread", threadId: "th-1" },
    ]);
    expect(validateCandidate(s, samplePersona(), c)).toEqual([]);
    const after = applyEffects(s, c.effects, c.id);
    expect(after.threads.find((t) => t.id === "th-1")?.resolved).toBe(true);
    expect(after.threads.find((t) => t.id === "th-t3-1")?.resolved).toBe(false);
  });

  it("既存の事実と同じIDの新しい事実、同じ候補の中で重なる新しい事実は付け替える。reveal_fact の factId は変えない", () => {
    const [c] = tidyEventCandidates(
      sampleState(),
      [
        candidate({
          effects: [
            { type: "add_fact", fact: { id: "fact-ability", content: "a" }, knownByProtagonist: false, characterIds: [] },
            { type: "add_fact", fact: { id: "fact-z", content: "b" }, knownByProtagonist: false, characterIds: [] },
            { type: "add_fact", fact: { id: "fact-z", content: "c" }, knownByProtagonist: false, characterIds: [] },
            { type: "reveal_fact", factId: "fact-ability", characterIds: ["npc-a"] },
          ],
        }),
      ],
      3,
    );
    expect(factIds(c.effects)).toEqual(["fact-t3-1", "fact-z", "fact-t3-2", null]);
    expect(c.effects[3]).toEqual({ type: "reveal_fact", factId: "fact-ability", characterIds: ["npc-a"] });
  });

  it("同じ回の別の候補どうしで新しい事実IDが同じでも、付け替えない（採用されるのは1つだけ）", () => {
    const addZ: WorldEffect = { type: "add_fact", fact: { id: "fact-z", content: "z" }, knownByProtagonist: false, characterIds: [] };
    const out = tidyEventCandidates(sampleState(), [candidate({ id: "ev-a", effects: [addZ] }), candidate({ id: "ev-b", effects: [addZ] })], 3);
    expect(out.map((c) => factIds(c.effects))).toEqual([["fact-z"], ["fact-z"]]);
  });

  it("集合の欄の重複を除き、change_bond の [A, A] は触らない", () => {
    const [c] = tidyEventCandidates(
      sampleState(),
      [
        candidate({
          involvedCharacterIds: ["npc-a", "npc-prof", "npc-a"],
          causeEventIds: ["ev-2", "ev-2"],
          relatedPersonaFactIds: ["pf-1", "pf-1"],
          effects: [
            { type: "add_fact", fact: { id: "fact-new", content: "x" }, knownByProtagonist: false, characterIds: ["npc-a", "npc-a"] },
            { type: "reveal_fact", factId: "fact-ability", characterIds: ["npc-prof", "npc-prof"] },
            { type: "change_bond", characterIds: ["npc-a", "npc-a"], delta: 5 },
          ],
        }),
      ],
      3,
    );
    expect(c.involvedCharacterIds).toEqual(["npc-a", "npc-prof"]);
    expect(c.causeEventIds).toEqual(["ev-2"]);
    expect(c.relatedPersonaFactIds).toEqual(["pf-1"]);
    expect(c.effects).toEqual([
      { type: "add_fact", fact: { id: "fact-new", content: "x" }, knownByProtagonist: false, characterIds: ["npc-a"] },
      { type: "reveal_fact", factId: "fact-ability", characterIds: ["npc-prof"] },
      { type: "change_bond", characterIds: ["npc-a", "npc-a"], delta: 5 },
    ]);
  });

  it("入力の候補を変更しない", () => {
    const c = candidate({
      id: "action-t3",
      involvedCharacterIds: ["npc-a", "npc-a"],
      effects: [{ type: "open_thread", thread: { id: "th-1", description: "x" } }],
    });
    const before = structuredClone(c);
    tidyEventCandidates(sampleState(), [c], 3);
    expect(c).toEqual(before);
  });
});

describe("tidyChoiceLabels", () => {
  const ch = (id: string, label: string, kind: ActionKind = "talk"): Choice => ({
    id,
    label,
    kind: "persona_aligned",
    intent: { kind, targetCharacterId: null, factId: null, approach: "normal", summary: "s" },
  });
  const labels = (choices: Choice[]) => tidyChoiceLabels(choices).map((c) => c.label);

  it("末尾の、種類と一致するタグを取り除く（全角・半角・大文字）", () => {
    expect(labels([ch("a", "友人Aに話しかける（talk）"), ch("b", "休む (Rest)", "rest")])).toEqual(["友人Aに話しかける", "休む"]);
  });

  it("種類と違うタグ・末尾でないタグは残す", () => {
    expect(labels([ch("a", "話す（rest）"), ch("b", "（talk）で話す")])).toEqual(["話す（rest）", "（talk）で話す"]);
  });

  it("取り除くと空になるなら元のまま", () => {
    expect(labels([ch("a", "（talk）")])).toEqual(["（talk）"]);
  });

  it("取り除いた結果が重なるものは、重なった全部を元に戻す（並び順を入れ替えても同じ）", () => {
    const a = ch("a", "話す（talk）");
    const b = ch("b", "話す (talk)");
    expect(labels([a, b])).toEqual(["話す（talk）", "話す (talk)"]);
    expect(labels([b, a])).toEqual(["話す (talk)", "話す（talk）"]);
  });

  it("取り除いた結果が、ほかの選択肢の元の文言と重なるなら元に戻す", () => {
    expect(labels([ch("a", "話す"), ch("b", "話す（talk）")])).toEqual(["話す", "話す（talk）"]);
    expect(labels([ch("b", "話す（talk）"), ch("a", "話す")])).toEqual(["話す（talk）", "話す"]);
  });

  it("文言以外は変えず、入力を変更しない", () => {
    const c = ch("a", "話す（talk）");
    const before = structuredClone(c);
    expect(tidyChoiceLabels([c])).toEqual([{ ...before, label: "話す" }]);
    expect(c).toEqual(before);
  });
});

describe("collapseRepeatedParagraphs", () => {
  it("完全に同じ段落が続いていれば、1つにする（9Bが導入文の最後の段落を3回続けて出したため）", () => {
    expect(collapseRepeatedParagraphs("A。\n\nB。\n\nB。\n\nB。")).toBe("A。\n\nB。");
  });

  it("離れた位置の同じ段落と、少し違う段落はそのまま", () => {
    expect(collapseRepeatedParagraphs("A。\n\nB。\n\nA。")).toBe("A。\n\nB。\n\nA。");
    expect(collapseRepeatedParagraphs("B。\n\nB！")).toBe("B。\n\nB！");
  });

  it("重複が無ければ、段落の区切りや末尾の改行も含めて元のまま", () => {
    const text = "A。\n\n\nB。\n「台詞」\n\nC。\n";
    expect(collapseRepeatedParagraphs(text)).toBe(text);
  });

  it("CRLFの区切りでも、続く同じ段落だけを1つにし、区切りは元のまま保つ", () => {
    expect(collapseRepeatedParagraphs("A。\r\n\r\nB。\r\n\r\nB。\r\n\r\nA。")).toBe("A。\r\n\r\nB。\r\n\r\nA。");
  });

  it("前後の空白だけが違う段落も、同じ段落として1つにする", () => {
    expect(collapseRepeatedParagraphs("A。\n\nB。\n\n B。 ")).toBe("A。\n\nB。");
  });
});

describe("splitParagraphs", () => {
  it("空行で段落に分ける（LF・CRLF・空白だけの行・続く空行を同じ区切りとして扱う。collapseRepeatedParagraphs と同じ区切り）", () => {
    expect(splitParagraphs("A。\n\nB。")).toEqual(["A。", "B。"]);
    expect(splitParagraphs("A。\r\n\r\nB。")).toEqual(["A。", "B。"]);
    expect(splitParagraphs("A。\n \u3000\nB。\n\n\n\nC。")).toEqual(["A。", "B。", "C。"]);
  });

  it("段落の中の改行と、段落の頭の字下げ（全角の空白）はそのまま。空の段落は除く", () => {
    expect(splitParagraphs("\n\nA。\n「台詞」\n\n\u3000B。\n\n")).toEqual(["A。\n「台詞」", "\u3000B。"]);
  });
});

describe("tidyGoals（設計書 2026-12-19 試遊2回目 7）", () => {
  it("前後の空白・空の項目・重複を除き、3件まで", () => {
    expect(tidyGoals([" a ", "", "a", "b", "  ", "c", "d"])).toEqual(["a", "b", "c"]);
    expect(tidyGoals([])).toEqual([]);
  });
});
