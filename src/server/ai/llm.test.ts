import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InitialWorldOutput, WorldSetupOutput } from "@/contracts/ai";
import { CreateWorldRequest } from "@/contracts/schemas";
import { samplePersona } from "@/lib/engine/fixtures";
import { createChatBackend } from "./chat-completions";
import { REQUEST_PROFILES, type AiConfig } from "./config";
import { AiGateway } from "./gateway";
import { LlmWorldLineAi } from "./llm";

const config: AiConfig = {
  endpoint: { provider: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", apiKey: null, modelId: "test-model" },
  request: REQUEST_PROFILES.lmstudio,
  strictSchema: false,
  reasoningEffort: null,
  maxConcurrency: 1,
  maxQueue: 1,
  structured: { temperature: 0, maxTokens: 500, timeoutMs: 1000, repairAttempts: 0 },
  narrative: { temperature: 0, maxTokens: 500, timeoutMs: 1000 },
};

/** AIの応答（JSON）を1回返す偽の通信 */
function aiReturning(output: unknown) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({ choices: [{ message: { content: JSON.stringify(output) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }),
  );
  return { ai: new LlmWorldLineAi(new AiGateway(config, createChatBackend(config.endpoint, fetchMock))), fetchMock };
}

/** 偽の通信に送られた要求の本文 */
function sentBody(fetchMock: ReturnType<typeof aiReturning>["fetchMock"]): { response_format?: { type: string } } {
  return JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
}

const persona = samplePersona();
const setup = { persona, title: "10秒の猶予", premise: "時間を止められる", rules: [{ id: "r1", description: "10秒まで" }], startDate: "2026-12-05T09:00:00+09:00" };

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("LlmWorldLineAi（人物像・世界線）", () => {
  it("inferPersonaFacts：既存の項目・否定した項目と同じ内容（前後の空白違いを含む）は返さない", async () => {
    const { ai, fetchMock } = aiReturning({
      facts: [
        { category: "value", content: "仲間と何かを作ることが好き" },
        { category: "value", content: " 将来的に起業したい " },
        { category: "daily", content: "夜型の生活をしている" },
      ],
    });
    const out = await ai.inferPersonaFacts({ persona });
    expect(out.facts).toEqual([{ category: "daily", content: "夜型の生活をしている" }]);
    expect(sentBody(fetchMock).response_format?.type).toBe("json_schema");
  });

  it("inferPersonaFacts：空白だけの項目は返さない", async () => {
    const { ai } = aiReturning({ facts: [{ category: "daily", content: "　" }, { category: "value", content: " \n " }, { category: "daily", content: "夜型" }] });
    expect((await ai.inferPersonaFacts({ persona })).facts).toEqual([{ category: "daily", content: "夜型" }]);
  });

  it("inferPersonaFacts：同じ応答の中で同じ内容が2回あれば、1件だけ返す", async () => {
    const { ai } = aiReturning({
      facts: [
        { category: "daily", content: "夜型の生活をしている" },
        { category: "tendency", content: "夜型の生活をしている " },
      ],
    });
    expect((await ai.inferPersonaFacts({ persona })).facts).toEqual([{ category: "daily", content: "夜型の生活をしている" }]);
  });

  it("proposeWorldSetup：提案は編集せずにそのまま作成リクエスト（CreateWorldRequest）に渡せる（前後の空白は取り除く）", async () => {
    const { ai } = aiReturning({
      title: " 10秒の猶予 ",
      rules: [{ description: " 1日3回まで " }],
      questions: [{ text: " 誰かに打ち明ける？ ", options: [" 打ち明ける ", "隠す"], allowFreeText: true }],
    });
    const out = await ai.proposeWorldSetup({ persona, premise: "時間を止められる" });
    expect(out.title).toBe("10秒の猶予");
    expect(out.rules).toEqual([{ description: "1日3回まで" }]);
    expect(out.questions[0]).toMatchObject({ text: "誰かに打ち明ける？", options: ["打ち明ける", "隠す"] });
    CreateWorldRequest.parse({
      personaId: "persona-1",
      title: out.title,
      premise: "時間を止められる",
      rules: out.rules,
      answers: [{ questionText: out.questions[0].text, answer: out.questions[0].options[0] }],
    });
  });

  it("proposeWorldSetup：空白だけのタイトル・ルール・質問・選択肢は使わない（作り直しても直らなければ AI_INVALID_OUTPUT）", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const good = { title: "t", rules: [{ description: "r" }], questions: [{ text: "q", options: ["a", "b"], allowFreeText: false }] };
    for (const bad of [
      { ...good, title: "   " },
      { ...good, rules: [{ description: "  " }] },
      { ...good, questions: [{ ...good.questions[0], text: " " }] },
      { ...good, questions: [{ ...good.questions[0], options: ["a", "  "] }] },
    ]) {
      const { ai } = aiReturning(bad);
      await expect(ai.proposeWorldSetup({ persona, premise: "p" }), JSON.stringify(bad)).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
    }
  });

  it("proposeWorldSetup：応答をそのまま WorldSetupOutput として返す", async () => {
    const proposal = {
      title: "10秒の猶予",
      rules: [{ description: "1日3回まで" }],
      questions: [{ text: "誰かに打ち明ける？", options: ["打ち明ける", "隠す"], allowFreeText: true }],
    };
    const { ai, fetchMock } = aiReturning(proposal);
    expect(WorldSetupOutput.parse(await ai.proposeWorldSetup({ persona, premise: "時間を止められる" }))).toEqual(proposal);
    expect(sentBody(fetchMock).response_format?.type).toBe("json_schema");
  });

  const initialOutput = (overrides: Record<string, unknown> = {}) => {
    const intent = { kind: "talk", targetCharacterId: "npc-1", factId: null, approach: "normal", summary: "話す" };
    const teacher = { id: "npc-1", name: "先生", role: "先生", goals: [], knownFactIds: ["fact-1"], memories: [], relationship: { description: "担当", recentChanges: [] } };
    return {
      protagonist: { occupation: "大学生", money: null, abilities: ["時間停止"], currentGoals: [] },
      characters: [teacher],
      facts: [{ id: "fact-1", content: "主人公は時間を止められる", knownByProtagonist: true }],
      openingNarrative: "朝だった。",
      choices: [
        { id: "c1", label: "先生と話す", kind: "persona_aligned", intent },
        { id: "c2", label: "タクに打ち明ける", kind: "unexpected", intent: { ...intent, kind: "reveal", targetCharacterId: "p-p-1", factId: "fact-1" } },
        { id: "c3", label: "課題を進める", kind: "persona_aligned", intent: { ...intent, kind: "work", targetCharacterId: null } },
        { id: "c4", label: "部屋で休む", kind: "persona_aligned", intent: { ...intent, kind: "rest", targetCharacterId: null } },
      ],
      ...overrides,
    };
  };

  it("createInitialWorld：4件とも使える出力は、そのまま InitialWorldOutput を通る", async () => {
    const { ai, fetchMock } = aiReturning(initialOutput());
    const out = InitialWorldOutput.parse(await ai.createInitialWorld(setup));
    expect(out.choices.map((c) => c.label)).toEqual(["先生と話す", "タクに打ち明ける", "課題を進める", "部屋で休む"]);
    expect(sentBody(fetchMock).response_format?.type).toBe("json_schema");
  });

  it("createInitialWorld：作られなかった枠を指す選択肢がある出力は使わない（4件とも使えないと作り直し。直らなければ AI_INVALID_OUTPUT。設計書 2026-12-19 試遊2回目）", async () => {
    const choices = initialOutput().choices;
    const broken = { ...choices[0], id: "c5", label: "誰かと話す", intent: { ...choices[0].intent, targetCharacterId: "npc-3" } };
    const { ai } = aiReturning(initialOutput({ choices: [...choices.slice(0, 3), broken] }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(ai.createInitialWorld(setup)).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
  });

  it("createInitialWorld：同じIDの人物がいる出力は使わない（作り直しても直らなければ AI_INVALID_OUTPUT）", async () => {
    const twin = { ...initialOutput().characters[0], name: "友人" };
    const { ai } = aiReturning(initialOutput({ characters: [...initialOutput().characters, twin] }));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(ai.createInitialWorld(setup)).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
  });
});
