# 人物像の推測・世界線の提案・初期の世界（H-8） 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `src/server/ai/llm.ts` の `inferPersonaFacts`・`proposeWorldSetup`・`createInitialWorld` を、本物のLLMで、契約どおりの出力を返すように実装する。

**Architecture:** 既存の4つと同じく、処理ごとに1回の構造化出力（`gateway.generateStructured`）。`createInitialWorld` は、AIが作るIDを枠（`npc-1`〜`npc-5`・`fact-1`〜`fact-10`）に固定したスキーマで生成し、作ったあとに純粋な関数で使えない参照を直す。プロンプトは `src/server/simulation/prompts.ts` に足す。

**Tech Stack:** TypeScript / zod 4 / Vitest。新しいライブラリは入れない。

**Spec:** [docs/superpowers/specs/2026-12-05-persona-world-ai-design.md](../specs/2026-12-05-persona-world-ai-design.md)

## Global Constraints

- [AGENTS.md](../../../AGENTS.md) に従う。契約（`src/contracts/`）は変えない。`src/lib/engine` はLLM・DB・Next.js・`src/contracts` に依存しない
- 出力の形：`PersonaInferenceOutput`（項目は最大6件）・`WorldSetupOutput`（ルール1〜6件、質問1〜3問・選択肢2〜5個）・`InitialWorldOutput`（追加の人物1〜5人、事実は最大10件、導入文は最大2000文字、選択肢2〜4件）
- AIが作る人物のIDは `npc-1`〜`npc-5`、事実のIDは `fact-1`〜`fact-10`
- 否定した項目（`status: "rejected"`）：`inferPersonaFacts` のプロンプトにだけ「推測しないもの」として入れる。ほかの2つには入れない
- 身近な人：`inferPersonaFacts` には入れない。`createInitialWorld` には登場人物ID（`p-<id>`）・呼び名・区分・ひとことを入れる
- プロンプトは字下げなしのJSON。システム部分は入力によらず同じ
- ログ・スクリプトの出力に、入力やAIの生成文をまるごと出さない（例外はコードと自分のメッセージだけ）
- 各タスクの最後で `npm run typecheck`・`npm run lint`・`npm test` がすべて通ること

## Review Focus

1. **身近な人が0人の人物像** → 初期の世界のスキーマは `npc-…` の枠だけで作れ、選択肢の相手も枠か null（Task 1）
2. **AIが作らなかった枠（`npc-3` など）を選択肢が指す** → 直しで相手が null になり、人に向けた行動は `other` になる（Task 1）
3. **打ち明ける選択肢が、主人公の知らない事実（`knownByProtagonist: false`）を指す** → 直しで `factId` が null になる（Task 1）
4. **人物像の推測が、否定した項目と同じ文を返す** → プログラムが捨てる（Task 3）
5. **上限いっぱいの入力**（職業50文字・興味10件・日常500文字・premise 200文字・身近な人8人）→ プロンプトが作れ、スキーマを strict に変換しても使えない記述が残らない（Task 1・Task 2）

---

## ファイル構成

| ファイル | 変更 | 責任 |
|---|---|---|
| `src/lib/engine/initial-world-schema.ts` | 新規 | 初期の世界のスキーマ（IDの枠）と、作ったあとの直し |
| `src/server/simulation/prompts.ts` | 変更 | 3つのプロンプト |
| `src/server/ai/llm.ts` | 変更 | 3つのメソッド |
| `scripts/try-setup.mts`・`package.json`・`AGENTS.md`・`docs/setup.md` | 新規・変更 | 実機で3つを順に試す `npm run try:setup` |

---

### Task 1: 初期の世界のスキーマと、作ったあとの直し

**Files:**
- Create: `src/lib/engine/initial-world-schema.ts`、`src/lib/engine/initial-world-schema.test.ts`
- Modify: `src/lib/engine/index.ts`（export）、`src/server/ai/json-schema.test.ts`（strict の検査に足す）

**Interfaces:**
- Produces：
  - `INITIAL_CHARACTER_IDS = ["npc-1", …, "npc-5"] as const`、`INITIAL_FACT_IDS = ["fact-1", …, "fact-10"] as const`
  - `type InitialWorldResult = InitialWorldDraft & { openingNarrative: string; choices: Choice[] }`（`InitialWorldDraft` は `relations.ts` のもの。契約の `InitialWorldOutput` が代入できる形）
  - `buildInitialWorldSchema(persona: UserPersona)`：zod スキーマ。人物の `id` は `INITIAL_CHARACTER_IDS` の列挙、事実の `id` と `knownFactIds` の要素は `INITIAL_FACT_IDS` の列挙、選択肢の `intent.targetCharacterId` は「`charactersFromPeople(persona.people)` のID＋`INITIAL_CHARACTER_IDS`」の列挙か null、`intent.factId` は `INITIAL_FACT_IDS` の列挙か null。ほかの欄と個数の上下限は `InitialWorldOutput` と同じ（人物1〜5・事実0〜10・選択肢2〜4でIDは重複しない・導入文1〜2000文字・主人公は `stats` なし）
  - `sanitizeInitialWorld(output: InitialWorldResult, persona: UserPersona): InitialWorldResult`（元を変えない）
- [ ] **Step 1: 失敗するテストを書く**（`initial-world-schema.test.ts`）
  - `buildInitialWorldSchema：枠以外の人物ID（"p-p-1" を人物に、"npc-6"）・事実ID（"fact-11"）は受け付けない`
  - `buildInitialWorldSchema：選択肢の相手は、身近な人の登場人物ID・npc 枠・null を受け付け、それ以外（"ghost"）は受け付けない`
  - `buildInitialWorldSchema：身近な人が0人でも作れ、相手は npc 枠と null だけ`
  - `sanitizeInitialWorld：同じIDの人物・事実の2回目以降を捨てる`
  - `sanitizeInitialWorld：knownFactIds から作られなかった事実を捨てる`
  - `sanitizeInitialWorld：作られなかった枠を指す相手は null、人に向けた行動（talk・reveal・help・confront）で相手も事実も無くなれば kind は other`
  - `sanitizeInitialWorld：作られていない事実・主人公が知らない事実を指す factId は null`
  - `sanitizeInitialWorld：直したあとの出力は InitialWorldOutput を通り、buildInitialWorld のあと全選択肢の intent が validateIntent に問題なし`（`InitialWorldOutput` はテストでだけ `@/contracts/ai` から読む）
  - `json-schema.test.ts`：`初期の世界のスキーマ（身近な人8人）を strict に変換しても、使えない記述が残らない`（既存の禁止語の検査と、object の additionalProperties・required の検査）
- [ ] **Step 2:** `npx vitest run src/lib/engine/initial-world-schema.test.ts src/server/ai/json-schema.test.ts` → FAIL（モジュールが無い）
- [ ] **Step 3:** 実装する。スキーマの人物・事実・主人公の欄は `schema.ts` の `Character`・`WorldFact`・`Protagonist` の shape から、IDの欄だけ列挙に差し替えて作る
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(engine): 初期の世界のIDを枠に固定するスキーマと、作ったあとの直しを追加する`

### Task 2: 3つのプロンプト

**Files:**
- Modify: `src/server/simulation/prompts.ts`、`src/server/simulation/prompts.test.ts`

**Interfaces:**
- Produces：
  - `buildPersonaInferencePrompt(persona: UserPersona): Prompt`
  - `buildWorldSetupPrompt(input: { persona: UserPersona; premise: string }): Prompt`
  - `buildInitialWorldPrompt(input: { persona: UserPersona; title: string; premise: string; rules: WorldRule[]; startDate: string }): Prompt`
- 中身（設計書 5.2〜5.4）：
  - 推測：職業・興味・価値観・日常・既存の項目（確認済み・未確認の `category` と `content`）・否定した項目の `content`（キー名 `doNotInfer`）。システムに「既存の項目・doNotInfer と同じ内容や言い換えを出さない」「推測できることが無ければ空」「最大6件」
  - 提案：premise・職業・興味・価値観・日常・使ってよい項目。システムに「ルールは premise の具体的な限界・代償を1〜6件」「質問は、premise が起きたとき本人がどう動くかを聞く1〜3問、選択肢2〜5個」「タイトルは50文字以内」
  - 初期の世界：premise・タイトル・ルール（説明だけ）・開始日・職業・興味・価値観・日常・使ってよい項目・身近な人（`id`＝登場人物ID、`nickname`、`relation`＝区分の日本語名、`note`）。システムに「身近な人は登場人物として出さない（すでにいる）。追加の人物は npc-1 から順に1〜5人」「事実は fact-1 から順」「選択肢を3件、persona_aligned と unexpected を混ぜる。相手は身近な人のIDか npc のID」「導入文は400〜600字、主人公を『あなた』とする二人称、選択肢は書かない」
- [ ] **Step 1: 失敗するテストを書く**（`prompts.test.ts` に追加）
  - 既存の `どのプロンプトにも共通` の3テスト（字下げなしのJSON・システム部分が状態によらず同じ・否定した項目を含まない）に、提案と初期の世界の2つを加える
  - `buildPersonaInferencePrompt：否定した項目は doNotInfer にだけ入り、身近な人（呼び名・ひとこと）は入らない`
  - `buildPersonaInferencePrompt：システム部分は人物像によらず同じ`
  - `buildInitialWorldPrompt：身近な人の登場人物ID（p-p-1）・呼び名・区分の日本語名が入る`
  - `buildWorldSetupPrompt・buildInitialWorldPrompt：上限いっぱいの人物像（mock.test.ts の maxPersona と同じ大きさ）でも作れる`
- [ ] **Step 2:** `npx vitest run src/server/simulation/prompts.test.ts` → FAIL
- [ ] **Step 3:** 実装する（既存の `personaForPrompt`・`RELATION_LABELS` を使う。`personaForPrompt` は否定した項目を除く）
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(ai): 人物像の推測・世界線の提案・初期の世界のプロンプトを追加する`

### Task 3: llm.ts の3つ

**Files:**
- Modify: `src/server/ai/llm.ts`（先頭の「未実装」のコメントを消す）
- Create: `src/server/ai/llm.test.ts`

**Interfaces:**
- Consumes: Task 1 の `buildInitialWorldSchema`・`sanitizeInitialWorld`、Task 2 の3つのプロンプト
- Produces：
  - `inferPersonaFacts`：`generateStructured(buildPersonaInferencePrompt(persona), PersonaInferenceOutput)` → 既存の項目（否定したものを含む）と `content` が同じもの（前後の空白を除いて比べる）を捨てる → `PersonaInferenceOutput.parse`
  - `proposeWorldSetup`：`generateStructured(buildWorldSetupPrompt({ persona, premise }), WorldSetupOutput)` → `WorldSetupOutput.parse`
  - `createInitialWorld`：`generateStructured(buildInitialWorldPrompt(...), buildInitialWorldSchema(persona))` → `sanitizeInitialWorld` → `InitialWorldOutput.parse`
  - どれも `signal` を渡す
- [ ] **Step 1: 失敗するテストを書く**（`llm.test.ts`。`new LlmWorldLineAi(new AiGateway(config, createChatBackend(config.endpoint, fetchMock)))` で、`fetchMock` がAIの応答（JSON文字列）を返す。`config` は `src/server/simulation/try-turn.test.ts` と同じ lmstudio の形）
  - `inferPersonaFacts：既存の項目・否定した項目と同じ内容（前後の空白違いを含む）は返さない`
  - `proposeWorldSetup：応答をそのまま WorldSetupOutput として返す`
  - `createInitialWorld：作られなかった枠を指す選択肢を直して返し、InitialWorldOutput を通る`
  - `3つとも、送った要求に response_format（json_schema）が付く`（`fetchMock` に渡った本文で確かめる）
- [ ] **Step 2:** `npx vitest run src/server/ai/llm.test.ts` → FAIL（未実装の例外）
- [ ] **Step 3:** 実装する
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(ai): 人物像の推測・世界線の提案・初期の世界をLLMで実装する`

### Task 4: 実機で試すスクリプトと文書

**Files:**
- Create: `scripts/try-setup.mts`
- Modify: `package.json`（`"try:setup": "tsx --conditions=react-server --tsconfig tsconfig.json scripts/try-setup.mts"`）、`AGENTS.md`（コマンド表）、`docs/setup.md`（「1ターンの使用量（計測）」の下に結果）、`docs/tasks.md`（H-8 の状態）、設計書（状態を「実装済み」に）

**Interfaces:**
- Consumes: `getWorldLineAi()`・`buildInitialWorld`・`validateIntent`・`samplePersona()`
- Produces：`npm run try:setup`
  - 順に：`inferPersonaFacts` → `proposeWorldSetup`（premise は `sampleState().premise`）→ 提案のルールと、各質問の最初の選択肢を回答として人物像に足した上で `createInitialWorld` → `buildInitialWorld`
  - 表示：各呼び出しの成否・所要時間・使用量（`try-turn.mts` と同じく `AI使用量` のログから。不明は不明と出す）・件数（推測した項目・ルール・質問・人物・事実・選択肢）・`buildInitialWorld` のあと選択肢の `intent` が全部 `validateIntent` に通ったか・導入文の先頭100文字
  - 失敗したら、コードと自分のメッセージだけを出して終了コード1
- [ ] **Step 1:** スクリプトを書き、`AI_PROVIDER=mock npm run try:setup` が最後まで進む
- [ ] **Step 2:** `npm run try:setup` を Groq で実行し、3つとも成功・選択肢がすべて検証を通ることを確かめる。結果（使用量・時間）を `docs/setup.md` に書く
- [ ] **Step 3:** `npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 4:** コミット `feat(scripts): 人物像から初期の世界までを実機で試す try:setup を追加する`
