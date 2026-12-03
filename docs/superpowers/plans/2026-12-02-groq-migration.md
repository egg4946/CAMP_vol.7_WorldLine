# Groq移行 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** LLMをLM StudioからGroq（クラウド）に切り替える。ただし展示当日は、環境変数を変えるだけでLM Studioに戻せる状態を保つ。

**Architecture:** `@lmstudio/sdk` をやめて、LLMとの通信を **OpenAI互換のChat Completions API**（`fetch` で直接呼ぶ）に一本化する。GroqとLM Studioはどちらもこの形式を話すので、違いは「接続先・APIキー・スキーマの厳しさ」の設定（プロファイル）だけになる。普段GroqでテストしているコードがそのままLM Studioでも動くので、展示当日の切り替えで新しいコードを通さずに済む。

**Tech Stack:** Next.js 16 / TypeScript / zod 4 / Vitest。新しいライブラリは入れない（`fetch` とSSEの読み取りは自前で書く）。

**Spec:** この計画の「方針」節（2026-12-02の会話で合意した内容）。

## 方針（合意済み）

- 普段は **Groq**。展示当日だけ **LM Studio** に戻す可能性がある → `AI_PROVIDER=groq | lmstudio | mock` で切り替える
- プライバシー対策：GroqのZero Data Retention（ZDR）をオンにする／LLMに送るのは今と同じ項目だけ（人物像に名前の欄は無い）／画面に「外部AI（Groq・米国）で処理する」という同意と、「実名・住所・電話番号を書かない」という注意を出す（画面を作るときの要件として `docs/product.md` に書く）
- Groqの接続先は **コードに固定**する（環境変数で変えられない）。LM Studioは今どおり `127.0.0.1` だけ
- 待ち行列・制限時間・作り直しは、今どおり `gateway.ts` が持つ

## Global Constraints

- 接続先：Groq = `https://api.groq.com/openai/v1`（定数）、LM Studio = `http://127.0.0.1:<port>`（`normalizeLocalBaseUrl` を今どおり使う）
- 環境変数：`AI_PROVIDER`（`groq` | `lmstudio` | `mock`、未設定なら `groq`）、`GROQ_API_KEY`、`GROQ_MODEL_ID`、`LM_STUDIO_BASE_URL`、`LM_STUDIO_MODEL_ID`、`AI_REASONING_EFFORT`（任意）。`AI_ENABLE_THINKING` は廃止する
- APIキーはログ・エラーメッセージ・テストに出さない。`.env` にだけ書く
- 出力は今どおり、生成後に必ずzodで検証する（strictモードは速くするためのもので、正しさの保証にはしない）
- コメント・エラーメッセージ・文書は日本語。`any` を使わない
- 契約の変更は Task 5 の `HealthResponse` だけ（`npm run openapi` で再生成して一緒にコミットする）
- `scripts/ssh-tunnel.mts`・`docs/vps-setup.md` は変えない（AGENTS.md §6）。`llm:share` / `llm:connect` は使わなくなるが、残しておく
- 完了の条件：`npm run typecheck` / `npm run lint` / `npm test` がすべて通る

## Review Focus

1. **Groqがスキーマを拒否する（HTTP 400）**：`oneOf`・`const`・空配列用の `{"not":{}}` などが、strictで受け付けられない可能性がある → 400は `AI_UNAVAILABLE`、ログにGroqの説明文を出す。`AI_STRUCTURED_STRICT=false` で回避できること（Task 4・6）
2. **無料枠の上限（429）**：8Kトークン/分に当たったら、`AI_BUSY` を返し、何秒待てばいいか（`retry-after`）を伝える。自動のリトライはしない（Task 4）
3. **推論モデルの思考部分**：gpt-oss/Qwenが `reasoning` 欄や `<think>…</think>` を返しても、JSONとして読む対象・物語に混ぜない（Task 3）
4. **ストリーミングの途中で切れる・`[DONE]` が来ない**：`finish_reason` が無いまま終わったら `AI_UNAVAILABLE`。`length` なら警告だけ出して続ける（今と同じ）（Task 3・4）
5. **展示当日、LM StudioのOpenAI互換APIで同じ要求が通るか**：`response_format: json_schema` とストリーミング。Task 8のリハーサルで実機確認する（9Bモデル向けにstrictを外す設定も確認）

---

## ファイル構成

| ファイル | 変更 | 責任 |
|---|---|---|
| `src/server/ai/config.ts` | 変更 | プロファイル（groq / lmstudio）の読み込み |
| `src/server/ai/json-schema.ts` | 新規 | zod → 生成用のJSON Schema（strict向けの変換） |
| `src/server/ai/chat-completions.ts` | 新規 | OpenAI互換APIとの通信（1回の要求・SSE・HTTPエラー） |
| `src/server/ai/gateway.ts` | 変更 | 待ち行列・期限・作り直し・エラーの変換（SDK依存をやめる） |
| `src/server/ai/llm.ts` | `lmstudio.ts` から改名 | `LlmWorldLineAi`（groqとlmstudioの両方で使う） |
| `src/server/ai/provider.ts` | 変更 | `AiProvider` に `groq` を足す |
| `src/server/ai/health.ts` | 変更 | プロバイダーごとの状態確認 |
| `src/contracts/schemas.ts` | 変更 | `HealthResponse` をプロバイダーに依存しない形に |
| 文書・CI・`.env.example` | 変更 | Task 7 |

---

### Task 1: 設定をプロファイル化する

**Files:**
- Modify: `src/server/ai/config.ts`
- Modify: `src/server/ai/provider.ts`（`aiProvider()` の型と既定値）
- Test: `src/server/ai/config.test.ts`（新規）

**Interfaces:**
- Produces:
  - `export type AiProvider = "groq" | "lmstudio" | "mock"` と `export function aiProvider(): AiProvider`（どちらも `provider.ts` から `config.ts` へ移し、`provider.ts` は再エクスポートする。`provider.ts` は `server-only` を読み込むので、テストは `config.ts` から import する）
  - `export const GROQ_BASE_URL = "https://api.groq.com/openai/v1"`
  - `export type LlmEndpoint = { provider: "groq" | "lmstudio"; baseUrl: string; apiKey: string | null; modelId: string }`
    - `baseUrl` はOpenAI互換APIの根元：groqは `GROQ_BASE_URL`、lmstudioは `` `${normalizeLocalBaseUrl(...)}/v1` ``
  - `loadAiConfig(provider: "groq" | "lmstudio" = 既定は aiProvider()。mock なら失敗)` の戻り値：`{ endpoint: LlmEndpoint; strictSchema: boolean; reasoningEffort: string | null; maxConcurrency; maxQueue; structured: {...今と同じ}; narrative: {...今と同じ} }`
  - 今の `baseUrl`・`modelId`・`enableThinking` は、`gateway.ts` が型チェックを通るように Task 4 まで残し、Task 4 で消す
  - `strictSchema`：`AI_STRUCTURED_STRICT`（`"false"` のときだけ false。既定はgroq=true・lmstudio=false）

- [ ] **Step 1: 失敗するテストを書く**（`config.test.ts`。`vi.stubEnv` で環境変数を差し替える）
  - `groq: GROQ_API_KEY が無いと「GROQ_API_KEYが設定されていません。」で失敗する`
  - `groq: 接続先は常に GROQ_BASE_URL（LM_STUDIO_BASE_URL などを設定しても変わらない）`
  - `groq: GROQ_MODEL_ID が無いと失敗する`
  - `lmstudio: baseUrl は http://127.0.0.1:1234/v1、apiKey は null`
  - `lmstudio: LM_STUDIO_BASE_URL=http://192.168.0.5:1234 は今どおり拒否する`
  - `strictSchema の既定は groq=true / lmstudio=false、AI_STRUCTURED_STRICT=false で groq も false`
  - `aiProvider(): 未設定なら groq、"foo" なら「AI_PROVIDERには groq・lmstudio・mock のどれかを設定してください」で失敗`
- [ ] **Step 2:** `npx vitest run src/server/ai/config.test.ts` → FAIL
- [ ] **Step 3:** 上の Interfaces どおりに `config.ts`・`provider.ts` を実装する（APIキーの値はエラーメッセージに入れない）
- [ ] **Step 4:** `npx vitest run src/server/ai/config.test.ts` → PASS
- [ ] **Step 5:** `npm run typecheck && npm test` → PASS のあと、コミット `feat(ai): AIの設定をgroq/lmstudioのプロファイルに分ける`

### Task 2: 生成用のJSON Schemaの変換

**Files:**
- Create: `src/server/ai/json-schema.ts`
- Modify: `src/server/ai/gateway.ts`（`toGenerationJsonSchema` をこちらへ移す）
- Test: `src/server/ai/json-schema.test.ts`（新規）

**Interfaces:**
- Produces: `toGenerationJsonSchema(schema: z.ZodType, options: { strict: boolean }): Record<string, unknown>`

変換の規則（`z.toJSONSchema(schema)` の結果を再帰的に書き換える）：
- 常に：`maxLength` を外す（今と同じ）。`$schema` を外す
- `strict: true` のときだけ、さらに次を行う
  - `minLength`・`pattern`・`format`・`minItems`・`maxItems`・`minimum`・`maximum` を外す（長さや範囲は生成後のzodが確かめる）
  - `oneOf` → `anyOf`
  - `const: v` → `enum: [v]`
  - `items: {"not": {}}`（`z.array(z.never()).max(0)`）→ `items: {"type": "string", "enum": [""]}`。空配列以外は生成後のzodが拒否する
  - すべての `type: "object"` に `additionalProperties: false` を付け、`required` を `properties` のキー全部にする

- [ ] **Step 1: 失敗するテストを書く**
  - `strict=false: maxLength だけが消え、ほかは z.toJSONSchema と同じ`
  - `strict=true: buildSimulationOutputSchema(sampleState(), samplePersona()) を変換すると、結果のJSON文字列に "oneOf" "const" "\"not\"" "minItems" "maxItems" "maxLength" "minLength" "$schema" のどれも含まれない`
  - `strict=true: すべてのobjectで additionalProperties === false かつ required が properties のキーと一致する`（再帰的に走査するヘルパーで確認）
  - `strict=true: z.literal("add_fact") は { type: "string", enum: ["add_fact"] } になる`
  - `strict=true: z.number().nullable() は type: ["number", "null"] のまま残る`
- [ ] **Step 2:** `npx vitest run src/server/ai/json-schema.test.ts` → FAIL
- [ ] **Step 3:** 実装する。`gateway.ts` の `toGenerationJsonSchema` は消し、新しいファイルから import する（既存の `gateway.test.ts` にこの関数のテストがあれば `json-schema.test.ts` へ移す。期待値は変えない）
- [ ] **Step 4:** `npx vitest run src/server/ai/json-schema.test.ts` → PASS
- [ ] **Step 5:** コミット `feat(ai): Groqのstrictモード向けにJSON Schemaを変換する`

### Task 3: OpenAI互換APIのクライアント

**Files:**
- Create: `src/server/ai/chat-completions.ts`
- Test: `src/server/ai/chat-completions.test.ts`（新規、偽の `fetch` を使う）

**Interfaces:**
- Consumes: `LlmEndpoint`（Task 1）
- Produces:
  ```ts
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
  export type ChatUsage = { promptTokens: number; completionTokens: number };
  export type ChatResult = { content: string; finishReason: FinishReason; usage: ChatUsage | null };
  export interface ChatBackend {
    complete(req: ChatRequest): Promise<ChatResult>;
    /** 本文を少しずつ返し、最後に ChatResult を返す（content は空でよい） */
    stream(req: Omit<ChatRequest, "jsonSchema">): AsyncGenerator<string, ChatResult>;
  }
  export class ChatHttpError extends Error { readonly status: number; readonly retryAfterSeconds: number | null; readonly detail: string }
  export function createChatBackend(endpoint: LlmEndpoint, fetchImpl?: typeof fetch): ChatBackend;
  ```

要求の内容：`POST {baseUrl}/chat/completions`。ヘッダーは `Content-Type: application/json`、`apiKey` があれば `Authorization: Bearer …`。本文は `model`・`messages`・`temperature`・`max_tokens`。`jsonSchema` があれば `response_format: { type: "json_schema", json_schema: { name, schema, strict } }`、`reasoningEffort` があれば `reasoning_effort`、ストリーミングなら `stream: true`。`redirect: "error"` と `signal` を必ず付ける。応答は zod で検証する（`choices[0].message.content`、`finish_reason`、`usage`）。

- [ ] **Step 1: 失敗するテストを書く**
  - `complete: 送る本文に model・messages・response_format(json_schema, strict) が入り、Authorization は apiKey があるときだけ付く`
  - `complete: content の <think>…</think> を取り除き、message.reasoning 欄は使わない`
  - `complete: finish_reason "length" → finishReason "length"、"stop" → "stop"、それ以外 → "other"`
  - `complete: HTTP 429 と retry-after: 7 → ChatHttpError(status 429, retryAfterSeconds 7)`
  - `complete: HTTP 400 の本文 {"error":{"message":"..."}} → ChatHttpError の detail にその message が入る`
  - `complete: エラーの message・detail に APIキーの文字列が含まれない`
  - `complete: 応答の形が想定外（choices が無い）→ ChatHttpError ではない Error を投げる`
  - `stream: SSE の data 行を順に読み、delta.content だけを返す（"data: [DONE]" で終わる。行が複数のチャンクに分かれて届いても正しく読む）`
  - `stream: <think>…</think> が複数のチャンクにまたがっても本文に出さない`
  - `stream: 最後の ChatResult に finish_reason と usage（最後のチャンクに付いていれば）が入る`
  - `stream: [DONE] も finish_reason も無いまま終わったら Error を投げる`
  - `signal が中断されたら fetch に同じ signal が渡っている（中断がそのまま伝わる）`
- [ ] **Step 2:** `npx vitest run src/server/ai/chat-completions.test.ts` → FAIL
- [ ] **Step 3:** 実装する。SSEは `response.body` を `TextDecoderStream` で読み、改行で区切って `data:` 行だけを扱う。`<think>` の除去は、ストリーミング用に「今が思考の中かどうか」を持つ小さな関数を作り、`complete` と `stream` で共有する
- [ ] **Step 4:** `npx vitest run src/server/ai/chat-completions.test.ts` → PASS
- [ ] **Step 5:** コミット `feat(ai): OpenAI互換APIのクライアントを追加する`

### Task 4: Gatewayを新しいクライアントに載せ替える（`@lmstudio/sdk` をやめる）

**Files:**
- Modify: `src/server/ai/gateway.ts`
- Modify: `src/server/ai/gateway.test.ts`（偽物を差し替える境界を `LlmClientLike` から `ChatBackend` に変える。**今あるテストの観点と期待値はすべて残す**）
- Rename: `src/server/ai/lmstudio.ts` → `src/server/ai/llm.ts`（`LmStudioWorldLineAi` → `LlmWorldLineAi`）
- Modify: `src/server/ai/provider.ts`、`src/server/ai/port.ts`（コメント）、`src/server/ai/queue.ts`（コメントのLM Studio依存の説明）
- Modify: `package.json`（`npm uninstall @lmstudio/sdk`）

**Interfaces:**
- Consumes: `loadAiConfig`（Task 1）、`toGenerationJsonSchema`（Task 2）、`ChatBackend` / `ChatHttpError` / `createChatBackend`（Task 3）
- Produces:
  - `new AiGateway(config: AiConfig, backend?: ChatBackend)`（既定は `createChatBackend(config.endpoint)`）
  - `getAiGateway(provider: "groq" | "lmstudio")`（プロバイダーが変わったら作り直す）
  - `generateStructured` / `streamText` の引数・戻り値は今と同じ

エラーの変換（`toAiError` に足す。中断と期限の扱いは今のまま）：
- `ChatHttpError` 429 → `AI_BUSY`「AIの利用上限に達しました。{n}秒ほど待ってから再試行してください。」（`retryAfterSeconds` が null なら「しばらく待ってから」）
- `ChatHttpError` 401/403 → `AI_UNAVAILABLE`「AIサービスの認証に失敗しました。APIキーを確認してください。」
- `ChatHttpError` その他 → `AI_UNAVAILABLE`。`console.error` に status と detail を出す
- 構造化出力で `finishReason === "length"` → 今の「途中で切れた」と同じく作り直しの対象
- 成功するたびに `console.info` で `usage`（入力・出力トークン数）を出す（無料枠の調整用。プロンプト本文は出さない）

- [ ] **Step 1: テストを書き換え・追加する**
  - 既存：作り直し・`AI_INVALID_OUTPUT`・期限（待ち行列を含む）・呼び出し側の中断・`AI_BUSY`（待ち行列）・`streamText` の各テストを、`ChatBackend` の偽物で同じ期待値のまま書き直す
  - 追加 `429 → AI_BUSY で、メッセージに retry-after の秒数が入る`
  - 追加 `401 → AI_UNAVAILABLE、メッセージにAPIキーが含まれない`
  - 追加 `構造化出力で finishReason=length → 作り直す（2回目で成功すれば結果を返す）`
  - 追加 `送る jsonSchema.strict は config.strictSchema と同じ`
- [ ] **Step 2:** `npx vitest run src/server/ai/gateway.test.ts` → FAIL
- [ ] **Step 3:** 実装し、config の古い欄（`baseUrl`・`modelId`・`enableThinking`）と `@lmstudio/sdk` を消す（`grep -r "@lmstudio/sdk" src scripts` の結果が0件になること）
- [ ] **Step 4:** `npm run typecheck && npm test` → PASS（`mock.test.ts` を含めてすべて通る）
- [ ] **Step 5:** コミット `refactor(ai): LLMとの通信をOpenAI互換APIに一本化する`

### Task 5: 状態確認（health）をプロバイダーに依存しない形にする（契約の変更）

**Files:**
- Modify: `src/contracts/schemas.ts`（`HealthResponse`）、`src/contracts/endpoints.ts`（`getHealth.description`）、`src/contracts/errors.ts`（`AI_UNAVAILABLE`・`AI_BUSY` の説明文）
- Modify: `src/server/ai/health.ts`、`src/server/ai/health.test.ts`、`src/app/api/system/health/route.ts`、`src/lib/api/client.test.ts`（固定データ）
- Regenerate: `docs/openapi.json`

**Interfaces:**
- 新しい `HealthResponse`：
  - `aiProvider: z.enum(["groq", "lmstudio", "mock"])`
  - `llm: z.enum(["READY", "MODEL_NOT_LOADED", "MODEL_NOT_FOUND", "UNAUTHORIZED", "UNREACHABLE", "INVALID_RESPONSE", "INVALID_CONFIGURATION", "NOT_USED"])`（`lmStudio` 欄を置き換える。`MODEL_LOADED` → `READY`。`UNAUTHORIZED` はgroqのAPIキーが無効なとき）
  - `configuredModel: z.string().nullable()`、`availableModels: z.array(z.string())`（`loadedModels` を改名。groqは使えるモデル一覧、lmstudioはロード済みのモデル）
- `export async function checkLlm(provider: "groq" | "lmstudio", fetchImpl?: typeof fetch): Promise<Omit<Health, "aiProvider">>`
  - groq：`GET {GROQ_BASE_URL}/models`（Bearer）。200で一覧に設定モデルがあれば `READY`、無ければ `MODEL_NOT_FOUND`。401/403 → `UNAUTHORIZED`。キー未設定 → `INVALID_CONFIGURATION`。トークンは消費しない
  - lmstudio：今の `/api/v0/models` の判定のまま（`MODEL_LOADED` を `READY` と読み替える）

- [ ] **Step 1: 失敗するテストを書く**（`health.test.ts`）
  - lmstudioの既存テストは、欄の名前（`llm`・`READY`・`availableModels`）だけ直して同じ観点を残す
  - `groq: 一覧に設定モデルがあれば READY、無ければ MODEL_NOT_FOUND`
  - `groq: 401 → UNAUTHORIZED / 通信失敗 → UNREACHABLE / キー未設定 → INVALID_CONFIGURATION（fetchを呼ばない）`
  - `groq: Authorization ヘッダーにキーを付けて GROQ_BASE_URL/models を呼ぶ`
- [ ] **Step 2:** `npx vitest run src/server/ai/health.test.ts` → FAIL
- [ ] **Step 3:** 契約・`health.ts`・route を実装し、`npm run openapi` を実行する
- [ ] **Step 4:** `npm run typecheck && npm test` → PASS（契約とopenapi.jsonの鮮度の検査を含む）
- [ ] **Step 5:** コミット `feat(api)!: 状態確認をAIプロバイダーに依存しない形にする`（`docs/openapi.json` も含める）

### Task 6: Groqの実機確認とモデル選び

**Files:**
- Modify: `.env`（ローカルだけ。コミットしない）
- Modify: `docs/setup.md`（結果を「Groqの設定」節に書く。下の Task 7 と同じコミットでもよい）

- [ ] **Step 1:** Groqの管理画面で **Zero Data Retentionをオンにする**。Limitsページで自分の組織の実際の上限を確認する（人がやる）
- [ ] **Step 2:** `.env` に `AI_PROVIDER=groq`・`GROQ_API_KEY`・`GROQ_MODEL_ID=openai/gpt-oss-120b` を設定し、`npm run dev` のあと `/api/system/health` が `"llm":"READY"` になることを確認する
- [ ] **Step 3:** `npm run try:simulation -- 3` を実行する。期待：3回とも「採用」が出る。ログの `usage` から1回あたりのトークン数を記録する
  - 400でスキーマを拒否されたら、`AI_STRUCTURED_STRICT=false` で再実行し、どの記述が拒否されたかを Task 2 の規則に足す（テストも足す）
- [ ] **Step 4:** `GROQ_MODEL_ID=qwen/qwen3.8-27b` でも Step 3 を行い、日本語の自然さ・候補の質・トークン数・秒数を比べてモデルを決める。必要なら `AI_REASONING_EFFORT`（gpt-ossは `low`）と `AI_STRUCTURED_MAX_TOKENS` を調整する
- [ ] **Step 5:** 決めた値と1回あたりのトークン数（＝1分に何回まで呼べるか）を `docs/setup.md` と `.env.example` に反映する

### Task 7: 文書・ルール・CIを更新する

**Files:**
- Modify: `AGENTS.md`（プロジェクトの技術一覧、§4「LLMは…」「LM Studioの接続先は…」、§6「外部のサービスに…」、コマンド表）
- Modify: `docs/architecture.md`（全体図・技術表・ディレクトリ）、`docs/setup.md`、`docs/product.md`（プライバシー節を追加）、`docs/api.md`（エラー表）、`docs/workflow.md`、`README.md`、`.github/pull_request_template.md`、`.github/workflows/ci.yml`（不要になった `LM_STUDIO_*` を消す。`AI_PROVIDER: mock` は残す）、`.env.example`

書く内容（決めておくこと）：
- `AGENTS.md` §6 を「ユーザーの入力を送ってよい外部サービスは **Groqだけ**（接続先は `config.ts` に固定）。ほかのサービスを足すときは人間に確認する。APIキーは `.env` にだけ書く」に置き換える。§4 の127.0.0.1の項目は「LM Studioを使うときの接続先は `127.0.0.1` だけ」に変える
- `docs/product.md` に「プライバシー」節：送る先（Groq・米国）、ZDRをオンにしていること、画面に出す同意文と入力の注意（実名・住所・電話番号を書かない）
- `docs/setup.md`：相方もホストも「GroqのAPIキーを `.env` に書く」だけで実機のLLMを使える（`llm:share` / `llm:connect` は不要になったと明記。スクリプトは残す）。**「展示当日にLM Studioへ切り替える手順」節**：`AI_PROVIDER=lmstudio`・`LM_STUDIO_MODEL_ID`・`AI_STRUCTURED_STRICT=false`（必要なら）を設定し、モデルの思考モードはLM Studio側でオフにして、health が `READY`、`npm run try:simulation -- 3` で3回成功することを確認する
- `docs/architecture.md`：全体図のLLMを「Groq（既定）／LM Studio（展示用の予備）」にする

- [ ] **Step 1:** 上の内容で各ファイルを書き換える
- [ ] **Step 2:** `grep -rn "LM_STUDIO\|LM Studio\|lmStudio\|AI_ENABLE_THINKING" --exclude-dir=node_modules --exclude-dir=.next .` を実行し、残っているものが「展示用の予備としてのLM Studio」の説明か `ssh-tunnel.mts`・`vps-setup.md` だけであることを確認する
- [ ] **Step 3:** `npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 4:** コミット `docs: LLMをGroqに切り替えた方針と手順を書く`

### Task 8: 展示当日に向けたローカル切り替えのリハーサル（12/15ごろまでに）

**Files:** なし（結果に応じて `docs/setup.md` の切り替え手順を直す）

- [ ] **Step 1:** ホストのPCで、`docs/setup.md` の「展示当日にLM Studioへ切り替える手順」をそのとおりに行う
- [ ] **Step 2:** `npm run try:simulation -- 3` → 3回とも「採用」。1回あたりの秒数を記録する
- [ ] **Step 3:** 画面から1ゲームを通して遊ぶ（プロフィール入力 → 世界線の作成 → 3ターン）。物語のストリーミングに思考部分（`<think>`）が混ざらないこと
- [ ] **Step 4:** `AI_PROVIDER=groq` に戻して、同じ確認が通ること（行き来できること）
- [ ] **Step 5:** 見つかった問題と、9Bモデル向けに変えた設定値を `docs/setup.md` に書いてコミットする
