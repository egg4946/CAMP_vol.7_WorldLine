import { describe, expect, it } from "vitest";
import { TRUST_COMMENTS } from "@/lib/copy";
import { trustBand, trustCommentOf } from "./trust-comment";

const person = (id: string, trust: number, recentChanges: string[] = []) => ({ id, trust, relationship: { recentChanges } });

describe("trustBand", () => {
  it("0〜19・20〜39・40〜59・60〜79・80〜100 の5段階に分ける", () => {
    const cases: [number, number][] = [
      [0, 0], [19, 0], [20, 1], [39, 1], [40, 2], [59, 2], [60, 3], [79, 3], [80, 4], [100, 4],
    ];
    for (const [trust, band] of cases) expect(trustBand(trust), `信頼 ${trust}`).toBe(band);
  });
});

describe("trustCommentOf", () => {
  it("信頼の段階の文から1つを使う", () => {
    expect(TRUST_COMMENTS[0]).toContain(trustCommentOf(person("a", 10)).line);
    expect(TRUST_COMMENTS[4]).toContain(trustCommentOf(person("a", 90)).line);
  });

  it("同じ人物なら、何度呼んでも同じ文（再描画のたびに変わらない）", () => {
    expect(trustCommentOf(person("char_mina", 65)).line).toBe(trustCommentOf(person("char_mina", 65)).line);
  });

  it("同じ段階でも、人物が違えば別の文になることがある", () => {
    const lines = new Set("abcdefghijklmnopqrstuvwxyz".split("").map((id) => trustCommentOf(person(id, 50)).line));
    expect(lines.size).toBeGreaterThanOrEqual(2);
  });

  it("関係の最近の変化は、最後の1件を前後の空白を取って添える", () => {
    expect(trustCommentOf(person("a", 50, ["前の変化", "  最後の変化 "])).recent).toBe("最後の変化");
  });

  it("最近の変化が無い・最後が空白だけなら、添えない", () => {
    expect(trustCommentOf(person("a", 50, [])).recent).toBeNull();
    expect(trustCommentOf(person("a", 50, ["前の変化", "  "])).recent).toBeNull();
  });

  it("どの文にも「主人公」と書かない（画面では「あなた」と呼ぶ）", () => {
    for (const line of TRUST_COMMENTS.flat()) expect(line).not.toContain("主人公");
  });
});
