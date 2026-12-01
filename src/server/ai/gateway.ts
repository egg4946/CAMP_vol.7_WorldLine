import "server-only";
import { Chat, LMStudioClient } from "@lmstudio/sdk";
import { z } from "zod";
import { loadAiConfig, type AiConfig } from "./config";
import { ConcurrencyQueue } from "./queue";

export type AiErrorCode = "AI_UNAVAILABLE" | "AI_TIMEOUT" | "AI_INVALID_OUTPUT" | "AI_BUSY";

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AiError";
  }
}

export type Prompt = { system: string; user: string };

/**
 * LM Studioとの接続はこのクラスに閉じ込める。
 * - 構造化出力：zodスキーマ → JSON Schemaで出力形式を強制し、zodで再検証。不正なら修復を指示して再試行
 * - 物語の描写：ストリーミングで少しずつ返す
 * - どちらも待ち行列を通し、GPUへの同時リクエストを防ぐ
 */
export class AiGateway {
  readonly #client: LMStudioClient;
  readonly #queue: ConcurrencyQueue;

  constructor(readonly config: AiConfig = loadAiConfig()) {
    this.#client = new LMStudioClient({ baseUrl: config.baseUrl.replace(/^http/, "ws") });
    this.#queue = new ConcurrencyQueue(config.maxConcurrency, config.maxQueue);
  }

  get queueStatus() {
    return { running: this.#queue.running, waiting: this.#queue.waiting };
  }

  async #model() {
    try {
      return await this.#client.llm.model(this.config.modelId);
    } catch (error) {
      throw new AiError("AI_UNAVAILABLE", "LM Studioへ接続できないか、指定モデルがロードされていません。", {
        cause: error,
      });
    }
  }

  async generateStructured<S extends z.ZodType>(prompt: Prompt, schema: S): Promise<z.infer<S>> {
    const { temperature, maxTokens, timeoutMs, repairAttempts } = this.config.structured;
    const jsonSchema = z.toJSONSchema(schema) as Record<string, unknown>;

    return this.#runQueued(async () => {
      const model = await this.#model();
      const signal = AbortSignal.timeout(timeoutMs);
      let lastError: unknown;

      for (let attempt = 0; attempt <= repairAttempts; attempt++) {
        const chat = Chat.from([
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
          ...(attempt === 0
            ? []
            : [
                {
                  role: "user" as const,
                  content: "直前の出力は検証に失敗しました。入力を見直し、JSON Schemaに適合するJSONオブジェクトだけを再出力してください。",
                },
              ]),
        ]);
        try {
          const result = await model.respond(chat, {
            structured: { type: "json", jsonSchema },
            temperature,
            maxTokens,
            enableThinking: this.config.enableThinking,
            signal,
          });
          if (result.stats.stopReason === "maxPredictedTokensReached") {
            throw new Error("出力上限に達してJSONが途中で切れました");
          }
          // 思考部分（<think>…）が混ざっても、それ以外だけをJSONとして読む
          return schema.parse(JSON.parse(result.nonReasoningContent));
        } catch (error) {
          if (signal.aborted) {
            throw new AiError("AI_TIMEOUT", `AI処理が制限時間（${timeoutMs}ms）を超えました。`, { cause: error });
          }
          console.warn(`AI構造化出力の検証に失敗しました（${attempt + 1}/${repairAttempts + 1}）`, error);
          lastError = error;
        }
      }
      throw new AiError("AI_INVALID_OUTPUT", "AI出力を検証できませんでした。再試行してください。", {
        cause: lastError,
      });
    });
  }

  /** 物語の描写をストリーミングで返す */
  async *streamText(prompt: Prompt): AsyncGenerator<string> {
    const { temperature, maxTokens, timeoutMs } = this.config.narrative;
    const getModel = () => this.#model();
    const enableThinking = this.config.enableThinking;
    try {
      yield* this.#queue.runStream(async function* () {
        const model = await getModel();
        const prediction = model.respond(
          Chat.from([
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ]),
          { temperature, maxTokens, enableThinking, signal: AbortSignal.timeout(timeoutMs) },
        );
        for await (const fragment of prediction) {
          // 思考部分はユーザーに見せない
          if (fragment.reasoningType !== "none") continue;
          if (fragment.content) yield fragment.content;
        }
      });
    } catch (error) {
      throw toAiError(error);
    }
  }

  async #runQueued<T>(task: () => Promise<T>): Promise<T> {
    try {
      return await this.#queue.run(task);
    } catch (error) {
      throw toAiError(error);
    }
  }
}

function toAiError(error: unknown): AiError {
  if (error instanceof AiError) return error;
  if (error instanceof Error && error.name === "QueueFullError") {
    return new AiError("AI_BUSY", error.message, { cause: error });
  }
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return new AiError("AI_TIMEOUT", "AI処理が制限時間を超えました。", { cause: error });
  }
  return new AiError("AI_UNAVAILABLE", "AI処理に失敗しました。", { cause: error });
}

/** 開発中のホットリロードでも接続と待ち行列を1つに保つ */
const globalForAi = globalThis as unknown as { aiGateway?: AiGateway };

export function getAiGateway(): AiGateway {
  globalForAi.aiGateway ??= new AiGateway();
  return globalForAi.aiGateway;
}
