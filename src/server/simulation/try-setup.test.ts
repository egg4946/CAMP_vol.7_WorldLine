import { expect, it, vi } from "vitest";
import { createChatBackend } from "@/server/ai/chat-completions";
import { REQUEST_PROFILES, type AiConfig } from "@/server/ai/config";
import { AiGateway } from "@/server/ai/gateway";
import { LlmWorldLineAi } from "@/server/ai/llm";
import { getWorldLineAi } from "@/server/ai/provider";

vi.mock("dotenv/config", () => ({}));
vi.mock("@/server/ai/provider", () => ({ aiProvider: () => "lmstudio", getWorldLineAi: vi.fn() }));

it("失敗した呼び出しでも、試行数・分かっている使用量・不明の件数・所要時間を出す", async () => {
  const config: AiConfig = {
    endpoint: { provider: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", apiKey: null, modelId: "test-model" },
    request: REQUEST_PROFILES.lmstudio,
    strictSchema: false,
    reasoningEffort: null,
    maxConcurrency: 1,
    maxQueue: 1,
    structured: { temperature: 0, maxTokens: 500, timeoutMs: 1000, repairAttempts: 1 },
    narrative: { temperature: 0, maxTokens: 500, timeoutMs: 1000 },
  };
  // 1回目：形が違う応答（使用量は分かる）→ 作り直し：429（使用量は不明）
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: { prompt_tokens: 400, completion_tokens: 100 } }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.mocked(getWorldLineAi).mockReturnValue(new LlmWorldLineAi(new AiGateway(config, createChatBackend(config.endpoint, fetchMock))));

  const exit = new Error("CLI 終了");
  const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
    throw exit;
  });
  const { info, warn } = console;
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await expect(import("../../../scripts/try-setup.mjs")).rejects.toBe(exit);
    const lines = [...log.mock.calls, ...error.mock.calls].map(([line]) => String(line));
    const failed = lines.find((l) => l.includes("人物像の推測（inferPersonaFacts）: 失敗"));
    expect(failed).toBeDefined();
    expect(failed).toContain("AI_BUSY");
    expect(failed).toContain("試行 2回");
    expect(failed).toContain("分かっている分 500（ほかに不明 1件。完全な合計ではない）");
    expect(failed).toMatch(/\d+\.\d秒/);
    expect(exitSpy).toHaveBeenCalledWith(1);
  } finally {
    vi.restoreAllMocks();
    console.info = info;
    console.warn = warn;
  }
});
