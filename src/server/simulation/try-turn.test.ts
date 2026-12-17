import { expect, it, vi } from "vitest";
import { createChatBackend } from "@/server/ai/chat-completions";
import type { AiConfig } from "@/server/ai/config";
import { AiGateway } from "@/server/ai/gateway";
import { LlmWorldLineAi } from "@/server/ai/llm";
import { getWorldLineAi } from "@/server/ai/provider";

vi.mock("dotenv/config", () => ({}));
vi.mock("@/server/ai/provider", () => ({ aiProvider: () => "lmstudio", getWorldLineAi: vi.fn() }));

it("作り直しが429でも既知の使用量を残し、Retry-After の小数秒を待って1回だけ再試行する", async () => {
  const config: AiConfig = {
    endpoint: { provider: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", apiKey: null, modelId: "test-model" },
    strictSchema: false,
    reasoningEffort: null,
    maxConcurrency: 1,
    maxQueue: 1,
    structured: { temperature: 0, maxTokens: 500, timeoutMs: 1000, repairAttempts: 1 },
    narrative: { temperature: 0, maxTokens: 500, timeoutMs: 1000 },
  };
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({
      choices: [{ message: { content: "{}" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 400, completion_tokens: 100 },
    }))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "12.5" } }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.mocked(getWorldLineAi).mockReturnValue(new LlmWorldLineAi(new AiGateway(config, createChatBackend(config.endpoint, fetchMock))));

  const { argv } = process;
  const { info, warn } = console;
  const exit = new Error("CLI 終了");
  const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => { throw exit; });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const realTimeout = globalThis.setTimeout;
  const timer = vi.spyOn(globalThis, "setTimeout").mockImplementation((callback, ms, ...args) =>
    realTimeout(callback, ms === 12_500 || ms === 5_000 ? 0 : ms, ...args));
  process.argv = [argv[0], "try-turn.mts", "heavy"];
  try {
    await expect(import("../../../scripts/try-turn.mjs")).rejects.toBe(exit);
    const lines = log.mock.calls.map(([line]) => String(line));
    expect(lines).toContain("  使用量：1回目の合計 500 / 作り直しを含む 分かっている分 500（ほかに不明 1件。完全な合計ではない）");
    expect(lines).toContain("→ 12.5秒待って、同じターンを1回だけやり直します（上の失敗はそのまま記録）");
    expect(timer).toHaveBeenCalledWith(expect.any(Function), 12_500);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(exitSpy).toHaveBeenCalledWith(1);
  } finally {
    process.argv = argv;
    vi.restoreAllMocks();
    console.info = info;
    console.warn = warn;
  }
});

it("reaction のケースは、固定の乱数の種で、世界の出来事が行動への反応のタネ（主人公のいる場面）になる", async () => {
  const { MockWorldLineAi } = await import("@/server/ai/mock");
  const { baseState, firstChoices, turnInput } = await import("../../../scripts/try-turn-cases.mjs");
  const { runTurn } = await import("./turn");
  const ai = new MockWorldLineAi(0);
  const seeds: unknown[] = [];
  const proposeEvents = ai.proposeEvents.bind(ai);
  ai.proposeEvents = async (input) => {
    seeds.push(input.seed);
    return proposeEvents(input);
  };
  // 回数（種の引数）を変えても、同じタネになる
  for (const run of [1, 2, 3]) {
    const gen = runTurn(turnInput("reaction", ai, baseState(), firstChoices, run));
    for (let next = await gen.next(); !next.done; next = await gen.next());
  }
  expect(seeds).toHaveLength(3);
  for (const seed of seeds) expect(seed).toMatchObject({ reactsToAction: true, withoutProtagonist: false, characterIds: ["npc-a"] });
});

it("reaction のケースは、何をしたか（ペンを消してみせた）が世界の出来事のプロンプトまで届く", async () => {
  const { MockWorldLineAi } = await import("@/server/ai/mock");
  const { baseState, firstChoices, turnInput } = await import("../../../scripts/try-turn-cases.mjs");
  const { runTurn } = await import("./turn");
  const { buildWorldEventPrompt } = await import("./prompts");
  const ai = new MockWorldLineAi(0);
  const prompts: string[] = [];
  const proposeEvents = ai.proposeEvents.bind(ai);
  ai.proposeEvents = async (input) => {
    prompts.push(buildWorldEventPrompt(input).user);
    return proposeEvents(input);
  };
  const gen = runTurn(turnInput("reaction", ai, baseState(), firstChoices, 1));
  for (let next = await gen.next(); !next.done; next = await gen.next());
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain("ペンを消してみせる");
});
