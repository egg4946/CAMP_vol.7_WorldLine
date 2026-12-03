import "server-only";
import { Chat, LMStudioClient } from "@lmstudio/sdk";
import { z } from "zod";
import { loadAiConfig, type AiConfig } from "./config";
import { AiError } from "./errors";
import { ConcurrencyQueue, QueueFullError } from "./queue";

export { AiError, type AiErrorCode } from "./errors";

export type Prompt = { system: string; user: string };

// ───── LM Studio SDK のうち、使う部分だけの型（テストで差し替えられるように） ─────

type StopReason = string;
type PredictionResultLike = { nonReasoningContent: string; stats: { stopReason: StopReason } };
type FragmentLike = { content: string; reasoningType: string };
type PredictionLike = PromiseLike<PredictionResultLike> & AsyncIterable<FragmentLike>;
type RespondOptions = {
  structured?: { type: "json"; jsonSchema: Record<string, unknown> };
  temperature: number;
  maxTokens: number;
  enableThinking: boolean;
  signal: AbortSignal;
};
export interface LlmModelLike {
  respond(chat: Chat, opts: RespondOptions): PredictionLike;
}
export interface LlmClientLike {
  llm: { model(modelKey: string, opts?: { signal?: AbortSignal }): Promise<LlmModelLike> };
}

/** 失敗とみなす停止理由（出力が途中で切れた・中断された・モデルが落ちた） */
const FAILED_STOP: ReadonlySet<StopReason> = new Set(["userStopped", "modelUnloaded", "failed"]);
const TRUNCATED_STOP: ReadonlySet<StopReason> = new Set(["maxPredictedTokensReached", "contextLengthReached"]);

/** 出力の形が不正だった（もう一度生成し直せば直る可能性がある） */
class InvalidOutputError extends Error {}

/**
 * LLMの生成を縛るためのJSON Schema。文字列の maxLength だけは外す。
 * LM Studio（llama.cpp）は maxLength を文法の繰り返し回数に展開するので、IDなどの多くの欄に付けると文法が大きくなる。
 * 実機で速度を確認した（1回22〜28秒）のは maxLength の無いスキーマなので、生成時の文法はそれと同じに保つ（速度への影響は未計測）。
 * 長さは生成後の zod の検証で必ず確かめ、違反していれば作り直す。
 */
export function toGenerationJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(strip);
    if (node === null || typeof node !== "object") return node;
    return Object.fromEntries(
      Object.entries(node as Record<string, unknown>)
        .filter(([key]) => key !== "maxLength")
        .map(([key, value]) => [key, strip(value)]),
    );
  };
  return strip(z.toJSONSchema(schema)) as Record<string, unknown>;
}

/**
 * LM Studioとの接続はこのクラスに閉じ込める。
 * - 制限時間は「待ち行列に入った時点」から数える（待ち・モデルの取得・生成のすべてを含む）
 * - 呼び出し側の signal（クライアントの切断など）で、待ち・モデルの取得・生成のどこでも中断できる
 * - 構造化出力：zodスキーマ → JSON Schemaで形式を強制し、zodで再検証する。
 *   作り直すのは「JSONやスキーマが不正」「途中で切れた」ときだけ。接続の失敗はすぐに AI_UNAVAILABLE
 * - 物語の描写：ストリーミングで返し、最後に停止理由を確認する
 */
export class AiGateway {
  readonly #client: LlmClientLike;
  readonly #queue: ConcurrencyQueue;

  constructor(
    readonly config: AiConfig = loadAiConfig(),
    client?: LlmClientLike,
  ) {
    this.#client = client ?? new LMStudioClient({ baseUrl: config.baseUrl.replace(/^http/, "ws") });
    this.#queue = new ConcurrencyQueue(config.maxConcurrency, config.maxQueue);
  }

  get queueStatus() {
    return { running: this.#queue.running, waiting: this.#queue.waiting };
  }

  async #model(signal: AbortSignal): Promise<LlmModelLike> {
    signal.throwIfAborted();
    try {
      return await this.#client.llm.model(this.config.modelId, { signal });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new AiError("AI_UNAVAILABLE", "LM Studioへ接続できないか、指定モデルを使えません。", { cause: error });
    }
  }

  async generateStructured<S extends z.ZodType>(
    prompt: Prompt,
    schema: S,
    options: { signal?: AbortSignal } = {},
  ): Promise<z.infer<S>> {
    const { temperature, maxTokens, timeoutMs, repairAttempts } = this.config.structured;
    const jsonSchema = toGenerationJsonSchema(schema);
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;

    try {
      return await this.#queue.run(async () => {
        const model = await this.#model(signal);
        let lastInvalid: unknown;

        for (let attempt = 0; attempt <= repairAttempts; attempt++) {
          const chat = Chat.from([
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
            ...(attempt === 0
              ? []
              : [{ role: "user" as const, content: "直前の出力は検証に失敗しました。入力を見直し、JSON Schemaに適合するJSONオブジェクトだけを再出力してください。" }]),
          ]);
          signal.throwIfAborted();
          let result: PredictionResultLike;
          try {
            result = await model.respond(chat, {
              structured: { type: "json", jsonSchema },
              temperature,
              maxTokens,
              enableThinking: this.config.enableThinking,
              signal,
            });
          } catch (error) {
            if (signal.aborted) throw error;
            throw new AiError("AI_UNAVAILABLE", "AIの生成に失敗しました。", { cause: error });
          }
          // SDKは中断されても「正常に終わった結果」を返すことがあるので、中断を先に確認する
          signal.throwIfAborted();
          try {
            return parseStructured(result, schema);
          } catch (error) {
            if (!(error instanceof InvalidOutputError)) throw error;
            console.warn(`AI構造化出力の検証に失敗しました（${attempt + 1}/${repairAttempts + 1}）: ${error.message}`);
            lastInvalid = error;
          }
        }
        throw new AiError("AI_INVALID_OUTPUT", "AI出力を検証できませんでした。再試行してください。", { cause: lastInvalid });
      }, signal);
    } catch (error) {
      throw toAiError(error, deadline, timeoutMs);
    }
  }

  /** 物語の描写をストリーミングで返す（思考部分は返さない） */
  async *streamText(prompt: Prompt, options: { signal?: AbortSignal } = {}): AsyncGenerator<string> {
    const { temperature, maxTokens, timeoutMs } = this.config.narrative;
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
    const getModel = () => this.#model(signal);
    const enableThinking = this.config.enableThinking;

    try {
      yield* this.#queue.runStream(async function* () {
        const model = await getModel();
        signal.throwIfAborted();
        const prediction = model.respond(
          Chat.from([
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ]),
          { temperature, maxTokens, enableThinking, signal },
        );
        for await (const fragment of prediction) {
          if (fragment.reasoningType !== "none") continue;
          if (fragment.content) yield fragment.content;
        }
        const result = await prediction;
        signal.throwIfAborted();
        const reason = result.stats.stopReason;
        if (FAILED_STOP.has(reason)) throw new AiError("AI_UNAVAILABLE", `AIの生成が途中で止まりました（${reason}）。`);
        if (TRUNCATED_STOP.has(reason)) console.warn(`物語の描写が出力上限で切れました（${reason}）`);
      }, signal);
    } catch (error) {
      throw toAiError(error, deadline, timeoutMs);
    }
  }
}

function parseStructured<S extends z.ZodType>(result: PredictionResultLike, schema: S): z.infer<S> {
  const reason = result.stats.stopReason;
  if (TRUNCATED_STOP.has(reason)) throw new InvalidOutputError(`出力が途中で切れました（${reason}）`);
  if (FAILED_STOP.has(reason)) throw new AiError("AI_UNAVAILABLE", `AIの生成が途中で止まりました（${reason}）。`);
  let json: unknown;
  try {
    // 思考部分（<think>…）が混ざっても、それ以外だけをJSONとして読む
    json = JSON.parse(result.nonReasoningContent);
  } catch {
    throw new InvalidOutputError("JSONではありません");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new InvalidOutputError(parsed.error.message);
  return parsed.data;
}

function toAiError(error: unknown, deadline: AbortSignal, timeoutMs: number): unknown {
  if (error instanceof AiError) return error;
  if (deadline.aborted) return new AiError("AI_TIMEOUT", `AI処理が制限時間（${timeoutMs}ms）を超えました。`, { cause: error });
  if (error instanceof QueueFullError) return new AiError("AI_BUSY", error.message, { cause: error });
  // 呼び出し側による中断（クライアントの切断など）は、そのまま伝える
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) return error;
  return new AiError("AI_UNAVAILABLE", "AI処理に失敗しました。", { cause: error });
}

/** 開発中のホットリロードでも接続と待ち行列を1つに保つ */
const globalForAi = globalThis as unknown as { aiGateway?: AiGateway };

export function getAiGateway(): AiGateway {
  globalForAi.aiGateway ??= new AiGateway();
  return globalForAi.aiGateway;
}
