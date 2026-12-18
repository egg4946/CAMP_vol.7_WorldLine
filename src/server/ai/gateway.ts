import "server-only";
import { z } from "zod";
import { ChatHttpError, createChatBackend, type ChatBackend, type ChatMessage, type ChatResult, type ChatUsage } from "./chat-completions";
import { loadAiConfig, type AiConfig, type LlmProvider } from "./config";
import { AiError } from "./errors";
import { toGenerationJsonSchema } from "./json-schema";
import { ConcurrencyQueue, QueueFullError } from "./queue";

export { AiError, type AiErrorCode } from "./errors";

export type Prompt = { system: string; user: string };

/**
 * 測定用の、AI呼び出し1回（試行1回）の記録。本文は含めない（トークン数・時間・検証の結果だけ）。
 * 測定スクリプトが onAiCall で受け取り、費用と「1回目で zod を通った割合」を数える。
 */
export type AiCallRecord = {
  kind: "structured" | "narrative";
  modelId: string;
  attempt: number;
  maxAttempts: number;
  /** 返らなかった（429・切断など）なら null。0として数えない */
  usage: ChatUsage | null;
  /** その試行の所要時間（待ち行列の待ちは含めない） */
  ms: number;
  /** 構造化出力が zod の検証を通ったか。上流の失敗や物語の描写では null */
  valid: boolean | null;
};

const callListeners = new Set<(record: AiCallRecord) => void>();

/** AI呼び出しの記録を受け取る（測定スクリプト用）。戻り値の関数で解除する */
export function onAiCall(listener: (record: AiCallRecord) => void): () => void {
  callListeners.add(listener);
  return () => callListeners.delete(listener);
}

function emitCall(record: AiCallRecord) {
  for (const listener of callListeners) listener(record);
}

/** 出力の形が不正だった（もう一度生成し直せば直る可能性がある） */
class InvalidOutputError extends Error {}

const REPAIR_INSTRUCTION = "直前の出力は検証に失敗しました。入力を見直し、JSON Schemaに適合するJSONオブジェクトだけを再出力してください。";

/**
 * LLM（Groq / Gemini / OpenAI / LM Studio）との通信はこのクラスに閉じ込める。通信そのものは ChatBackend（OpenAI互換API）が行う。
 * - 制限時間は「待ち行列に入った時点」から数える（待ち・生成のすべてを含む）
 * - 呼び出し側の signal（クライアントの切断など）で、待ち・生成のどこでも中断できる
 * - 構造化出力：zodスキーマ → JSON Schemaで形式を強制し、zodで再検証する。
 *   作り直すのは「JSONやスキーマが不正」「途中で切れた」ときだけ。接続やHTTPの失敗はすぐにエラーにする
 * - 物語の描写：ストリーミングで返し、最後に終わった理由を確認する
 * - 利用上限（HTTP 429）は AI_BUSY。自動ではリトライしない
 */
export class AiGateway {
  readonly #backend: ChatBackend;
  readonly #queue: ConcurrencyQueue;

  constructor(
    readonly config: AiConfig = loadAiConfig(),
    backend?: ChatBackend,
  ) {
    this.#backend = backend ?? createChatBackend(config.endpoint, fetch, config.request);
    this.#queue = new ConcurrencyQueue(config.maxConcurrency, config.maxQueue);
  }

  get queueStatus() {
    return { running: this.#queue.running, waiting: this.#queue.waiting };
  }

  async generateStructured<S extends z.ZodType>(
    prompt: Prompt,
    schema: S,
    options: { signal?: AbortSignal } = {},
  ): Promise<z.infer<S>> {
    const { temperature, maxTokens, timeoutMs, repairAttempts } = this.config.structured;
    const jsonSchema = { name: "output", schema: toGenerationJsonSchema(schema, { strict: this.config.strictSchema, nullableEnum: this.config.request.nullableEnum }), strict: this.config.strictSchema };
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
    const backend = this.#backend;
    const reasoningEffort = this.config.reasoningEffort;
    const modelId = this.config.endpoint.modelId;

    try {
      return await this.#queue.run(async () => {
        let lastInvalid: unknown;

        for (let attempt = 0; attempt <= repairAttempts; attempt++) {
          const messages: ChatMessage[] = [
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
            ...(attempt === 0 ? [] : [{ role: "user" as const, content: REPAIR_INSTRUCTION }]),
          ];
          signal.throwIfAborted();
          const started = Date.now();
          const emit = (usage: ChatUsage | null, valid: boolean | null) =>
            emitCall({ kind: "structured", modelId, attempt: attempt + 1, maxAttempts: repairAttempts + 1, usage, ms: Date.now() - started, valid });
          let result: ChatResult;
          try {
            result = await backend.complete({ messages, temperature, maxTokens, signal, jsonSchema, reasoningEffort });
          } catch (error) {
            if (isServerSideInvalidJson(error)) {
              // Groqは出力がスキーマに合わないと、自分で検証して 400 を返す。不正な出力と同じく作り直す
              // 説明（detail）には生成文が含まれうるので、ログにはコードだけを出す
              console.warn(`AI構造化出力の検証に失敗しました（${attempt + 1}/${repairAttempts + 1}）: json_validate_failed`);
              logUsage("構造化出力", { index: attempt + 1, max: repairAttempts + 1 }, null);
              emit(null, false);
              lastInvalid = error;
              continue;
            }
            // 上流を呼んで失敗した試行も、集計から抜けないよう「不明」として1行出す
            logUsage("構造化出力", { index: attempt + 1, max: repairAttempts + 1 }, null);
            emit(null, null);
            if (signal.aborted || error instanceof ChatHttpError) throw error;
            throw new AiError("AI_UNAVAILABLE", "AIの生成に失敗しました。", { cause: error });
          }
          // 中断に従わずに結果が返ってきても、期限切れ・切断なら成功にしない
          signal.throwIfAborted();
          logUsage("構造化出力", { index: attempt + 1, max: repairAttempts + 1 }, result.usage);
          try {
            const parsed = parseStructured(result, schema);
            emit(result.usage, true);
            return parsed;
          } catch (error) {
            emit(result.usage, error instanceof InvalidOutputError ? false : null);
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

  /** 物語の描写をストリーミングで返す（思考部分は ChatBackend が取り除く） */
  async *streamText(prompt: Prompt, options: { signal?: AbortSignal } = {}): AsyncGenerator<string> {
    const { temperature, maxTokens, timeoutMs } = this.config.narrative;
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline;
    const backend = this.#backend;
    const reasoningEffort = this.config.reasoningEffort;
    const modelId = this.config.endpoint.modelId;
    const messages: ChatMessage[] = [
      { role: "system", content: prompt.system },
      { role: "user", content: prompt.user },
    ];

    try {
      yield* this.#queue.runStream(async function* () {
        signal.throwIfAborted();
        const started = Date.now();
        const emit = (usage: ChatUsage | null) =>
          emitCall({ kind: "narrative", modelId, attempt: 1, maxAttempts: 1, usage, ms: Date.now() - started, valid: null });
        let result: ChatResult;
        let hasVisibleText = false;
        try {
          const stream = backend.stream({ messages, temperature, maxTokens, signal, reasoningEffort });
          // 見える文章が出たかを数えながら、そのまま流す（戻り値の ChatResult も受け取るので yield* は使わない）
          try {
            for (;;) {
              const step = await stream.next();
              if (step.done) {
                result = step.value;
                break;
              }
              if (step.value.trim()) hasVisibleText = true;
              yield step.value;
            }
          } finally {
            // 読み手が途中でやめたときも、上流の生成を閉じる
            await stream.return(undefined as never);
          }
        } catch (error) {
          // 上流を呼んで失敗した試行も、集計から抜けないよう「不明」として1行出す
          logUsage("物語の描写", { index: 1, max: 1 }, null);
          emit(null);
          throw error;
        }
        signal.throwIfAborted();
        logUsage("物語の描写", { index: 1, max: 1 }, result.usage);
        emit(result.usage);
        if (result.finishReason === "other") throw new AiError("AI_UNAVAILABLE", "AIの生成が途中で止まりました。");
        if (result.finishReason === "length") console.warn("物語の描写が出力上限で切れました。");
        // 思考だけで出力上限を使い切ると、本文が空のまま終わる。空の描写を成功として保存しない
        if (!hasVisibleText) throw new AiError("AI_INVALID_OUTPUT", "AIが物語の描写を返しませんでした。再試行してください。");
      }, signal);
    } catch (error) {
      throw toAiError(error, deadline, timeoutMs);
    }
  }
}

function parseStructured<S extends z.ZodType>(result: ChatResult, schema: S): z.infer<S> {
  if (result.finishReason === "length") throw new InvalidOutputError("出力が途中で切れました（length）");
  if (result.finishReason === "other") throw new AiError("AI_UNAVAILABLE", "AIの生成が途中で止まりました。");
  let json: unknown;
  try {
    json = JSON.parse(result.content);
  } catch {
    throw new InvalidOutputError("JSONではありません");
  }
  const parsed = schema.safeParse(json);
  // zod のメッセージには列挙値（主人公の目標文など）が含まれるので、種別と件数だけにする
  if (!parsed.success) throw new InvalidOutputError(summarizeIssues(parsed.error.issues));
  return parsed.data;
}

function isServerSideInvalidJson(error: unknown): boolean {
  return error instanceof ChatHttpError && error.status === 400 && error.code === "json_validate_failed";
}

/** 検証エラーを「種別×件数」だけの文にする（例：invalid_value×2, too_big×1） */
function summarizeIssues(issues: ReadonlyArray<{ code: string }>): string {
  const counts = new Map<string, number>();
  for (const issue of issues) counts.set(issue.code, (counts.get(issue.code) ?? 0) + 1);
  return `スキーマ違反 ${[...counts].map(([code, n]) => `${code}×${n}`).join(", ")}`;
}

/** ログに出してよい、上流のエラーコード。それ以外の任意の文字列は「その他」にする */
const KNOWN_UPSTREAM_CODES: ReadonlySet<string> = new Set([
  "json_validate_failed",
  "rate_limit_exceeded",
  "invalid_request_error",
  "invalid_api_key",
  "model_not_found",
  "model_decommissioned",
  "context_length_exceeded",
  "internal_error",
  "service_unavailable",
]);

function loggableCode(code: string | null): string {
  if (code === null) return "コードなし";
  return KNOWN_UPSTREAM_CODES.has(code) ? code : "その他";
}

/**
 * 無料枠の調整用に、使ったトークン数だけを出す（プロンプトや出力の本文は出さない）。
 * 試行番号を付け、作り直しの分と1回目を区別できるようにする。使用量が返らなかった試行も「不明」として1行出す。
 */
function logUsage(kind: string, attempt: { index: number; max: number }, usage: ChatResult["usage"]) {
  const label = `AI使用量（${kind}・${attempt.index}/${attempt.max}回目）`;
  if (!usage) {
    console.info(`${label}: 不明`);
    return;
  }
  const { promptTokens, cachedPromptTokens, completionTokens } = usage;
  console.info(`${label}: 入力 ${promptTokens}（キャッシュ ${cachedPromptTokens}） / 出力 ${completionTokens} トークン`);
}

function toAiError(error: unknown, deadline: AbortSignal, timeoutMs: number): unknown {
  if (error instanceof AiError) return error;
  if (deadline.aborted) return new AiError("AI_TIMEOUT", `AI処理が制限時間（${timeoutMs}ms）を超えました。`, { cause: error });
  if (error instanceof QueueFullError) return new AiError("AI_BUSY", error.message, { cause: error });
  if (error instanceof ChatHttpError) return fromHttpError(error);
  // 呼び出し側による中断（クライアントの切断など）は、そのまま伝える
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) return error;
  return new AiError("AI_UNAVAILABLE", "AI処理に失敗しました。", { cause: error });
}

/**
 * AIサービスのエラーをAPIのエラーにする。
 * ログには、状態・エラーの種類（code）・利用上限の数字だけを出す。説明（detail）は上流の任意の文字列で、
 * 入力や生成文が混ざりうるため、そのままは出さない。
 */
function fromHttpError(error: ChatHttpError): AiError {
  if (error.status === 429) {
    const limit = parseRateLimit(error.detail);
    if (limit) console.warn(`AIの利用上限（${limit.kind}）: 上限 ${limit.limit} / 使用 ${limit.used} / 要求 ${limit.requested}`);
    const wait = error.retryAfterSeconds === null ? "しばらく" : `${error.retryAfterSeconds}秒ほど`;
    return new AiError("AI_BUSY", `AIの利用上限に達しました。${wait}待ってから再試行してください。`, {
      cause: error,
      retryAfterSeconds: error.retryAfterSeconds,
    });
  }
  console.error(`AIサービスがエラーを返しました（HTTP ${error.status}、${loggableCode(error.code)}）`);
  if (error.status === 401 || error.status === 403) {
    return new AiError("AI_UNAVAILABLE", "AIサービスの認証に失敗しました。APIキーを確認してください。", { cause: error });
  }
  return new AiError("AI_UNAVAILABLE", "AIサービスを利用できません。", { cause: error });
}

/** Groqの429の説明から、上限の種類（TPM・RPDなど）と数字だけを取り出す。形が違えば null */
function parseRateLimit(detail: string): { kind: string; limit: number; used: number; requested: number } | null {
  const kind = /\((TPM|TPD|RPM|RPD)\)/.exec(detail)?.[1];
  const numbers = /Limit (\d+), Used (\d+), Requested (\d+)/.exec(detail);
  if (!kind || !numbers) return null;
  return { kind, limit: Number(numbers[1]), used: Number(numbers[2]), requested: Number(numbers[3]) };
}

/** 開発中のホットリロードでも、接続と待ち行列をプロバイダーごとに1つに保つ */
const globalForAi = globalThis as unknown as { aiGateway?: { provider: LlmProvider; gateway: AiGateway } };

export function getAiGateway(provider: LlmProvider): AiGateway {
  if (globalForAi.aiGateway?.provider !== provider) {
    globalForAi.aiGateway = { provider, gateway: new AiGateway(loadAiConfig(provider)) };
  }
  return globalForAi.aiGateway.gateway;
}
