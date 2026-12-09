import { describe, expect, it } from "vitest";
import { SETUP_STEPS, stepStates } from "./steps";

describe("stepStates", () => {
  it("今の段階より前は済み、後はまだ", () => {
    expect(stepStates("rules")).toEqual({ profile: "done", understanding: "done", rules: "current", story: "todo" });
    expect(stepStates("profile")).toEqual({ profile: "current", understanding: "todo", rules: "todo", story: "todo" });
  });

  it("段階は4つで、名前は設計書の順", () => {
    expect(SETUP_STEPS.map((s) => s.label)).toEqual(["あなたのこと", "AIの理解", "世界のルール", "物語"]);
  });
});
