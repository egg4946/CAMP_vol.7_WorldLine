import { expect, it, vi } from "vitest";
import { getWorldLineAi } from "@/server/ai/provider";

vi.mock("dotenv/config", () => ({}));
vi.mock("@/server/ai/provider", () => ({ aiProvider: () => "groq", getWorldLineAi: vi.fn() }));

it("AIの初期化（設定の読み込み）に失敗しても、スタックを出さず、コードと自分のメッセージだけを出して終わる", async () => {
  vi.mocked(getWorldLineAi).mockImplementation(() => {
    throw new Error("必須の環境変数 GROQ_API_KEY がありません");
  });
  const exit = new Error("CLI 終了");
  const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
    throw exit;
  });
  vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(import("../../../scripts/try-setup.mjs")).rejects.toBe(exit);
    const lines = error.mock.calls.map((args) => args.map(String).join(" "));
    expect(lines.some((l) => l.includes("AIの初期化に失敗しました"))).toBe(true);
    expect(lines.join("\n")).not.toMatch(/\n\s+at /);
    for (const call of error.mock.calls) for (const arg of call) expect(arg).not.toBeInstanceOf(Error);
    expect(exitSpy).toHaveBeenCalledWith(1);
  } finally {
    vi.restoreAllMocks();
  }
});
