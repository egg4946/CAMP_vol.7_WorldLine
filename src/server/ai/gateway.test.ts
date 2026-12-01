/**
 * LM Studio を使わずに、AiGateway の失敗・期限・中断の扱いを検査する（SDKの境界を偽物に差し替える）。
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { AiConfig } from "./config";
import { AiError } from "./errors";
import { AiGateway, type LlmClientLike, type LlmModelLike } from "./gateway";

type Result = { nonReasoningContent: string; stats: { stopReason: string } };
type Fragment = { content: string; reasoningType: string };

/** respond() の戻り値（Promise かつ AsyncIterable）を作る */
function prediction(result: Promise<Result>, fragments: Fragment[] = []) {
  return Object.assign(result, {
    async *[Symbol.asyncIterator]() {
      for (const f of fragments) yield f;
    },
  });
}

const ok = (content: string, stopReason = "eosFound"): Result => ({ nonReasoningContent: content, stats: { stopReason } });

/** signal が中断されるまで終わらない生成（中断されると SDK と同じく「停止した結果」で終わる） */
function hanging(signal: AbortSignal) {
  return prediction(
    new Promise<Result>((resolve) => {
      if (signal.aborted) return resolve(ok("", "userStopped"));
      signal.addEventListener("abort", () => resolve(ok("", "userStopped")), { once: true });
    }),
  );
}

/** 中断を無視して、決まった時間がたってから終わる生成（中断に従わないSDKの想定） */
function slow(ms: number) {
  return prediction(new Promise<Result>((resolve) => setTimeout(() => resolve(ok('{"answer":0}')), ms)));
}

function config(overrides: Partial<AiConfig["structured"]> = {}): AiConfig {
  return {
    baseUrl: "http://127.0.0.1:1234",
    modelId: "test-model",
    maxConcurrency: 1,
    maxQueue: 4,
    enableThinking: false,
    structured: { temperature: 0, maxTokens: 100, timeoutMs: 1000, repairAttempts: 1, ...overrides },
    narrative: { temperature: 0, maxTokens: 100, timeoutMs: 1000 },
  };
}

function gatewayWith(respond: LlmModelLike["respond"], cfg = config(), model?: LlmClientLike["llm"]["model"]) {
  const respondMock = vi.fn(respond);
  const client: LlmClientLike = { llm: { model: model ?? (async () => ({ respond: respondMock })) } };
  return { gateway: new AiGateway(cfg, client), respond: respondMock };
}

const Schema = z.object({ answer: z.number() });
const prompt = { system: "s", user: "u" };
const quiet = () => vi.spyOn(console, "warn").mockImplementation(() => {});

describe("AiGateway.generateStructured", () => {
  it("スキーマどおりのJSONを返す", async () => {
    const { gateway } = gatewayWith(() => prediction(Promise.resolve(ok('{"answer":42}'))));
    expect(await gateway.generateStructured(prompt, Schema)).toEqual({ answer: 42 });
  });

  it("生成を縛るJSON Schemaには maxLength を含めない（生成が遅くなるため）。長さは生成後に検証し、違反なら作り直す", async () => {
    const spy = quiet();
    const Limited = z.object({ id: z.string().min(1).max(3), list: z.array(z.string().max(2)).max(2) });
    const outputs = ['{"id":"toolong","list":[]}', '{"id":"ok","list":["a"]}'];
    const { gateway, respond } = gatewayWith(() => prediction(Promise.resolve(ok(outputs.shift()!))));
    expect(await gateway.generateStructured(prompt, Limited)).toEqual({ id: "ok", list: ["a"] });
    const sent = JSON.stringify(respond.mock.calls[0][1].structured?.jsonSchema);
    expect(sent).not.toContain("maxLength");
    expect(sent).toContain('"minLength":1');
    expect(sent).toContain('"maxItems":2');
    expect(respond).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it("JSONやスキーマが不正なら、修復を指示して作り直す", async () => {
    const spy = quiet();
    const outputs = ["not json", '{"answer":1}'];
    const { gateway, respond } = gatewayWith(() => prediction(Promise.resolve(ok(outputs.shift()!))));
    expect(await gateway.generateStructured(prompt, Schema)).toEqual({ answer: 1 });
    expect(respond).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it("作り直しても不正なら AI_INVALID_OUTPUT", async () => {
    const spy = quiet();
    const { gateway, respond } = gatewayWith(() => prediction(Promise.resolve(ok('{"answer":"x"}'))));
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_INVALID_OUTPUT" });
    expect(respond).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it("出力上限で切れたJSONは使わず作り直す", async () => {
    const spy = quiet();
    const outputs = [ok('{"answer":', "maxPredictedTokensReached"), ok('{"answer":3}')];
    const { gateway, respond } = gatewayWith(() => prediction(Promise.resolve(outputs.shift()!)));
    expect(await gateway.generateStructured(prompt, Schema)).toEqual({ answer: 3 });
    expect(respond).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it("接続の失敗は作り直さず、すぐ AI_UNAVAILABLE", async () => {
    const { gateway, respond } = gatewayWith(() => prediction(Promise.reject(new Error("ECONNREFUSED"))));
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    expect(respond).toHaveBeenCalledTimes(1);
  });

  it("モデルを取得できなければ AI_UNAVAILABLE", async () => {
    const { gateway } = gatewayWith(
      () => prediction(Promise.resolve(ok("{}"))),
      config(),
      async () => {
        throw new Error("model not found");
      },
    );
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
  });

  it("制限時間を超えたら AI_TIMEOUT。SDKが「停止した結果」を返しても成功にしない", async () => {
    const { gateway } = gatewayWith((_chat, opts) => hanging(opts.signal), config({ timeoutMs: 50 }));
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_TIMEOUT" });
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
  });

  it("制限時間は待ち行列に入った時点から数える（待っている間に期限切れ → AI_TIMEOUT、枠は残らない）", async () => {
    // 1つ目が中断に従わず 200ms 枠を占有し続ける。2つ目は待っている間（60ms）に期限切れになる
    const { gateway, respond } = gatewayWith(() => slow(200), config({ timeoutMs: 60 }));
    const first = gateway.generateStructured(prompt, Schema);
    const started = Date.now();
    const second = gateway.generateStructured(prompt, Schema);
    await expect(second).rejects.toMatchObject({ code: "AI_TIMEOUT" });
    expect(Date.now() - started).toBeLessThan(180);
    // 1つ目も、生成が終わった時点で期限切れなので成功にしない
    await expect(first).rejects.toMatchObject({ code: "AI_TIMEOUT" });
    expect(respond).toHaveBeenCalledTimes(1);
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
  });

  it("呼び出し側の中断（クライアントの切断）は、生成にも伝わり、AiErrorではなく中断として失敗する", async () => {
    const { gateway } = gatewayWith((_chat, opts) => hanging(opts.signal));
    const controller = new AbortController();
    const pending = gateway.generateStructured(prompt, Schema, { signal: controller.signal });
    controller.abort();
    const error = await pending.catch((e) => e);
    expect(error).not.toBeInstanceOf(AiError);
    expect(error.name).toBe("AbortError");
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
  });

  it("待ち行列が満杯なら AI_BUSY", async () => {
    const cfg = { ...config({ timeoutMs: 200 }), maxQueue: 1 };
    const { gateway } = gatewayWith((_chat, opts) => hanging(opts.signal), cfg);
    const a = gateway.generateStructured(prompt, Schema).catch(() => {});
    const b = gateway.generateStructured(prompt, Schema).catch(() => {});
    await expect(gateway.generateStructured(prompt, Schema)).rejects.toMatchObject({ code: "AI_BUSY" });
    await Promise.all([a, b]);
  });
});

describe("AiGateway.streamText", () => {
  async function read(gen: AsyncIterable<string>) {
    let text = "";
    for await (const t of gen) text += t;
    return text;
  }

  it("思考部分を除いた文章を順に返す", async () => {
    const { gateway } = gatewayWith(() =>
      prediction(Promise.resolve(ok("", "eosFound")), [
        { content: "考え中", reasoningType: "reasoning" },
        { content: "あ", reasoningType: "none" },
        { content: "い", reasoningType: "none" },
      ]),
    );
    expect(await read(gateway.streamText(prompt))).toBe("あい");
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
  });

  it("生成が失敗で止まったら AI_UNAVAILABLE（途中までの文章を成功扱いにしない）", async () => {
    const { gateway } = gatewayWith(() => prediction(Promise.resolve(ok("", "failed")), [{ content: "あ", reasoningType: "none" }]));
    await expect(read(gateway.streamText(prompt))).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
    expect(gateway.queueStatus).toEqual({ running: 0, waiting: 0 });
  });

  it("制限時間を超えたら AI_TIMEOUT", async () => {
    const cfg = { ...config(), narrative: { temperature: 0, maxTokens: 10, timeoutMs: 50 } };
    const { gateway } = gatewayWith((_chat, opts) => hanging(opts.signal), cfg);
    await expect(read(gateway.streamText(prompt))).rejects.toMatchObject({ code: "AI_TIMEOUT" });
  });
});
