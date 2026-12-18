/**
 * OpenAI互換のChat Completions APIとの通信（Groq・Gemini・OpenAI・LM Studio がこの形式を話す）。
 * サービスごとの違い（temperature・出力の上限の名前・ストリーミングの使用量・store）は RequestProfile に従う。
 * ここは「1回の要求を送って結果を読む」ことだけを受け持つ。
 * 待ち行列・制限時間・作り直し・エラーコードへの変換は gateway.ts が受け持つ。
 */
import { z } from "zod";
import { REQUEST_PROFILES, type LlmEndpoint, type RequestProfile } from "./config";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
export type ChatRequest = {
  messages: ChatMessage[];
  temperature: number;
  maxTokens: number;
  signal: AbortSignal;
  jsonSchema?: { name: string; schema: Record<string, unknown>; strict: boolean };
  reasoningEffort?: string | null;
};
export type FinishReason = "stop" | "length" | "other";
/** cachedPromptTokens：入力のうちプロンプトキャッシュに乗った分（Groqはこの分を利用上限に数えない） */
export type ChatUsage = { promptTokens: number; cachedPromptTokens: number; completionTokens: number };
export type ChatResult = { content: string; finishReason: FinishReason; usage: ChatUsage | null };

export interface ChatBackend {
  complete(req: ChatRequest): Promise<ChatResult>;
  /** 本文を少しずつ返し、最後に ChatResult を返す（content は空） */
  stream(req: Omit<ChatRequest, "jsonSchema">): AsyncGenerator<string, ChatResult>;
}

/** AIサービスがHTTPのエラーを返した */
export class ChatHttpError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterSeconds: number | null,
    /** サービスが返した説明（APIキーは取り除いてある） */
    readonly detail: string,
    /** サービスが返したエラーの種類（Groqの json_validate_failed など）。無ければ null */
    readonly code: string | null = null,
  ) {
    super(`AIサービスがエラーを返しました（HTTP ${status}）。`);
    this.name = "ChatHttpError";
  }
}

const Usage = z.object({
  prompt_tokens: z.number(),
  completion_tokens: z.number(),
  prompt_tokens_details: z.object({ cached_tokens: z.number().optional() }).nullable().optional(),
});

const CompletionResponse = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional() }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: Usage.nullable().optional(),
});

const StreamChunk = z.object({
  choices: z
    .array(
      z.object({
        delta: z.object({ content: z.string().nullable().optional() }).optional(),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .optional(),
  usage: Usage.nullable().optional(),
  /** Groqはストリーミングの最後に、使用量をここへ入れる */
  x_groq: z.object({ usage: Usage.nullable().optional() }).optional(),
  /** ストリームの途中で上流が失敗したとき、このフレームだけが届く */
  error: z.object({ message: z.string().optional(), code: z.string().nullable().optional() }).optional(),
});

/** ストリームの途中で届いたエラーを表す状態（HTTPの状態ではないので、上流の失敗を示す 502 として扱う） */
const STREAM_ERROR_STATUS = 502;

const ErrorBody = z.object({ error: z.object({ message: z.string(), code: z.string().nullable().optional() }) });

export function createChatBackend(
  endpoint: LlmEndpoint,
  fetchImpl: typeof fetch = fetch,
  profile: RequestProfile = REQUEST_PROFILES[endpoint.provider],
): ChatBackend {
  async function send(req: ChatRequest, stream: boolean): Promise<Response> {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (endpoint.apiKey) headers.Authorization = `Bearer ${endpoint.apiKey}`;
    const body: Record<string, unknown> = {
      model: endpoint.modelId,
      messages: req.messages,
      [profile.maxTokensField]: req.maxTokens,
    };
    if (profile.sendTemperature) body.temperature = req.temperature;
    if (profile.storeFalse) body.store = false;
    if (req.jsonSchema) body.response_format = { type: "json_schema", json_schema: req.jsonSchema };
    if (req.reasoningEffort) body.reasoning_effort = req.reasoningEffort;
    if (stream) {
      body.stream = true;
      // 使用量は、最後に choices が空のチャンクで届く
      if (profile.streamUsage === "stream_options") body.stream_options = { include_usage: true };
    }

    const response = await fetchImpl(`${endpoint.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: req.signal,
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) throw await toHttpError(response, endpoint.apiKey, req.signal);
    return response;
  }

  return {
    async complete(req) {
      const response = await send(req, false);
      let body: unknown;
      try {
        body = await response.json();
      } catch (error) {
        // 中断されたなら、想定外の形ではなく中断として失敗させる（呼び出し側が中断と期限切れを区別できるように）
        req.signal.throwIfAborted();
        if (error instanceof Error && error.name === "AbortError") throw error;
        body = undefined;
      }
      const parsed = CompletionResponse.safeParse(body);
      if (!parsed.success) throw new Error("AIサービスの応答の形が想定外です。");
      const choice = parsed.data.choices[0];
      const content = stripLeadingThink(choice.message.content ?? "").trim();
      return { content, finishReason: toFinishReason(choice.finish_reason), usage: toUsage(parsed.data.usage) };
    },

    async *stream(req) {
      const response = await send(req, true);
      if (!response.body) throw new Error("AIサービスの応答に本文がありません。");
      const filter = new ThinkFilter();
      let finishReason: FinishReason | null = null;
      let usage: ChatUsage | null = null;

      for await (const data of sseData(response.body)) {
        if (data === "[DONE]") break;
        let json: unknown;
        try {
          json = JSON.parse(data);
        } catch {
          throw new Error("AIサービスのストリームの形が想定外です。");
        }
        const chunk = StreamChunk.safeParse(json);
        if (!chunk.success) throw new Error("AIサービスのストリームの形が想定外です。");
        if (chunk.data.error) {
          const detail = (chunk.data.error.message ?? "").slice(0, 500);
          throw new ChatHttpError(STREAM_ERROR_STATUS, null, endpoint.apiKey ? detail.replaceAll(endpoint.apiKey, "***") : detail, chunk.data.error.code ?? null);
        }
        usage = toUsage(chunk.data.usage ?? chunk.data.x_groq?.usage) ?? usage;
        for (const choice of chunk.data.choices ?? []) {
          const visible = filter.push(choice.delta?.content ?? "");
          // すでに受け取ったチャンクの残りでも、中断後は返さない
          req.signal.throwIfAborted();
          if (visible) yield visible;
          if (choice.finish_reason) finishReason = toFinishReason(choice.finish_reason);
        }
      }
      const rest = filter.flush();
      req.signal.throwIfAborted();
      if (rest) yield rest;
      // 正常な終わり方は、終了理由（finish_reason）が届いていること。[DONE] だけでは正常とみなさない
      if (finishReason === null) throw new Error("AIサービスの応答が途中で切れました。");
      return { content: "", finishReason, usage };
    },
  };
}

async function toHttpError(response: Response, apiKey: string | null, signal: AbortSignal): Promise<ChatHttpError> {
  let text = "";
  try {
    text = await response.text();
  } catch (error) {
    // 本文を読んでいる途中の中断は、HTTPエラー（429 など）にせず中断として伝える
    signal.throwIfAborted();
    if (error instanceof Error && error.name === "AbortError") throw error;
  }
  let detail = text.slice(0, 500);
  let code: string | null = null;
  try {
    const parsed = ErrorBody.safeParse(JSON.parse(text));
    if (parsed.success) {
      detail = parsed.data.error.message;
      code = parsed.data.error.code ?? null;
    }
  } catch {
    // 本文がJSONでなければ、そのまま（先頭だけ）使う
  }
  if (apiKey) detail = detail.replaceAll(apiKey, "***");
  const retryAfter = Number(response.headers.get("retry-after"));
  return new ChatHttpError(response.status, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null, detail, code);
}

function toFinishReason(reason: string | null | undefined): FinishReason {
  if (reason === "stop") return "stop";
  if (reason === "length") return "length";
  return "other";
}

function toUsage(usage: z.infer<typeof Usage> | null | undefined): ChatUsage | null {
  if (!usage) return null;
  return {
    promptTokens: usage.prompt_tokens,
    cachedPromptTokens: usage.prompt_tokens_details?.cached_tokens ?? 0,
    completionTokens: usage.completion_tokens,
  };
}

/** SSE の本文から data: 行の中身を順に返す（行がチャンクをまたいでも組み立てる） */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line.startsWith("data:")) yield line.slice(5).trim();
      }
    }
    const last = buffer.trim();
    if (last.startsWith("data:")) yield last.slice(5).trim();
  } finally {
    // [DONE] で抜けた・途中で失敗したときも、上流の接続を解放する（残ると生成が続きトークンを使う）
    await reader.cancel().catch(() => {});
  }
}

const OPEN = "<think>";
const CLOSE = "</think>";

/**
 * 1回の応答（構造化出力など）から、本文の前にある思考部分を取り除く。本文（JSON）の中身は書き換えない。
 * - 応答全体がそのまま有効なJSONなら、何もしない（JSONの文字列の中にある <think> や </think> を守る）
 * - 先頭が <think> なら、最初の </think> までを捨てる（閉じていなければ全体が思考）
 * - 開始タグが無く </think> がある（チャットテンプレートがプロンプト側で <think> を開くモデル）なら、
 *   最初の </think> までを捨てる。思考文の中に [ や { があってもよい
 * 残りがJSONとして正しいかは、呼び出し側（gateway.ts）が検証する
 */
function stripLeadingThink(text: string): string {
  if (isJson(text)) return text;
  const trimmed = text.trimStart();
  const close = trimmed.indexOf(CLOSE);
  if (trimmed.startsWith(OPEN)) return close < 0 ? "" : trimmed.slice(close + CLOSE.length);
  return close < 0 ? text : trimmed.slice(close + CLOSE.length);
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * 推論モデルが本文に混ぜる思考部分（<think>…</think>）を取り除く。
 * タグが複数のチャンクに分かれて届いても正しく扱うため、タグの途中かもしれない末尾は次のチャンクまで持っておく。
 */
class ThinkFilter {
  #buffer = "";
  #inThink = false;

  push(text: string): string {
    this.#buffer += text;
    let out = "";
    for (;;) {
      if (this.#inThink) {
        const end = this.#buffer.indexOf(CLOSE);
        if (end < 0) {
          this.#buffer = this.#buffer.slice(-(CLOSE.length - 1));
          return out;
        }
        this.#buffer = this.#buffer.slice(end + CLOSE.length);
        this.#inThink = false;
      } else {
        const start = this.#buffer.indexOf(OPEN);
        if (start >= 0) {
          out += this.#buffer.slice(0, start);
          this.#buffer = this.#buffer.slice(start + OPEN.length);
          this.#inThink = true;
          continue;
        }
        const keep = partialTagLength(this.#buffer);
        out += this.#buffer.slice(0, this.#buffer.length - keep);
        this.#buffer = this.#buffer.slice(this.#buffer.length - keep);
        return out;
      }
    }
  }

  flush(): string {
    const rest = this.#inThink ? "" : this.#buffer;
    this.#buffer = "";
    return rest;
  }
}

/** 末尾が "<think>" の先頭部分（"<", "<th" など）なら、その長さ */
function partialTagLength(text: string): number {
  for (let n = Math.min(OPEN.length - 1, text.length); n > 0; n--) {
    if (OPEN.startsWith(text.slice(-n))) return n;
  }
  return 0;
}
