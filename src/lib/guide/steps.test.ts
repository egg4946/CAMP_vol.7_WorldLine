import { describe, expect, it } from "vitest";
import { SETUP_STEPS, stepBack, stepStates } from "./steps";

describe("stepBack", () => {
  it("①はタイトルへ、②は①へ、③は②へ戻る", () => {
    expect(stepBack("profile")).toEqual({ href: "/", label: "タイトルへ戻る" });
    expect(stepBack("understanding")).toEqual({ href: "/start", label: "あなたのことへ戻る" });
    expect(stepBack("rules")).toEqual({ href: "/me", label: "AIの理解へ戻る" });
  });

  it("④物語（ターンの画面）には段階の戻るを出さない（画面の上に一覧とトップへのボタンがある）", () => {
    expect(stepBack("story")).toBeNull();
  });
});

describe("stepStates", () => {
  it("今の段階より前は済み、後はまだ", () => {
    expect(stepStates("rules")).toEqual({ profile: "done", understanding: "done", rules: "current", story: "todo" });
    expect(stepStates("profile")).toEqual({ profile: "current", understanding: "todo", rules: "todo", story: "todo" });
  });

  it("段階は4つで、名前は設計書の順", () => {
    expect(SETUP_STEPS.map((s) => s.label)).toEqual(["あなたのこと", "AIの理解", "世界のルール", "物語"]);
  });
});
