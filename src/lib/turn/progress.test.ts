import { describe, expect, it } from "vitest";
import { progressMessage } from "./progress";

const outcome = { summary: "うまくいった", level: "success" as const };

describe("progressMessage", () => {
  it("順番待ちなら、待っている人数を出す", () => {
    expect(progressMessage({ queuedPosition: 2, outcome: null, text: "" })).toBe("順番を待っています（あと2人）");
  });

  it("行動の結果が出る前は、行動を反映している", () => {
    expect(progressMessage({ queuedPosition: null, outcome: null, text: "" })).toBe("あなたの行動を、世界に反映しています…");
  });

  it("結果が出て、物語がまだ届いていなければ、この先を考えている", () => {
    expect(progressMessage({ queuedPosition: null, outcome, text: "" })).toBe("この先に起きることを考えています…");
  });

  it("物語が届き始めたら、物語を書いている", () => {
    expect(progressMessage({ queuedPosition: null, outcome, text: "あなたは" })).toBe("物語を書いています…");
  });
});
