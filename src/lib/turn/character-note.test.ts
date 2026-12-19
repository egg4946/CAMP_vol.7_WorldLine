import { describe, expect, it } from "vitest";
import { latestRelationshipChangeOf, relationshipNoteOf } from "./character-note";

describe("relationshipNoteOf", () => {
  it("役割と違えば、関係の説明を出す", () => {
    expect(relationshipNoteOf({ role: "よく一緒にいる友人", relationship: { description: "気の置けない友人" } })).toBe("気の置けない友人");
  });

  it("役割と同じ文なら出さない（身近な人から作った人物は、最初は同じ文が入る）", () => {
    expect(relationshipNoteOf({ role: "友人。お調子者", relationship: { description: "友人。お調子者" } })).toBeNull();
  });

  it("前後の空白だけが違うときも同じとみなす", () => {
    expect(relationshipNoteOf({ role: "友人。お調子者", relationship: { description: " 友人。お調子者\n" } })).toBeNull();
  });

  it("関係の説明が空なら出さない", () => {
    expect(relationshipNoteOf({ role: "家族", relationship: { description: "  " } })).toBeNull();
  });
});

describe("latestRelationshipChangeOf（設計書 2026-12-19 試遊2回目 9）", () => {
  it("関係の最近の変化の最後の1件（前後の空白は除く）", () => {
    expect(latestRelationshipChangeOf({ relationship: { recentChanges: ["a", " b "] } })).toBe("b");
  });
  it("無い・空なら null", () => {
    expect(latestRelationshipChangeOf({ relationship: { recentChanges: [] } })).toBeNull();
    expect(latestRelationshipChangeOf({ relationship: { recentChanges: ["a", "  "] } })).toBeNull();
  });
});
