# AGENTS.md — AIエージェント向けのルール

このリポジトリで作業するAI（Claude Code / Codex / Cursor など）は、**作業を始める前にこのファイルを最後まで読み、必ず守ること。**
人間向けの詳しい説明は `docs/`（`docs/README.md` から辿る）にある。迷ったら推測で進めず、`docs/` を読むか人間に確認する。

## プロジェクト

WorldLine：現実の自分を主人公に、ありえない出来事が起きたあとの人生をAIがシミュレーションするWebゲーム。
Next.js 16（App Router）/ TypeScript / Tailwind CSS 4 + shadcn/ui / PostgreSQL 16 + Prisma 7 / クラウドLLM（Groq・Gemini・OpenAI。展示は Gemini 3.8 Flash か GPT-6 Luna を実測で選ぶ）/ Vitest。
企画と原則：`docs/product.md`。構成：`docs/architecture.md`。

## 絶対に守ること

### 1. 契約が正本（いちばん重要）

- APIとAI出力の形は **`src/contracts/` だけで決める**。`endpoints.ts`（API一覧）・`schemas.ts`（形）・`errors.ts`（エラー）・`ai.ts`（AI出力）
- **契約に無いAPIを作らない。** 新しいAPIが必要なら、先に `src/contracts/endpoints.ts` に追加する
- **人間の指示なしに既存の契約を変えない。** 実装と契約が合わないときは、実装を契約に合わせる。契約の変更が必要だと思ったら、変更せずに人間に提案する
- 契約を変えたら必ず `npm run openapi` で `docs/openapi.json` を再生成し、一緒にコミットする
- `docs/openapi.json` と `src/generated/` は生成物。**手で編集しない**

### 2. APIの実装（`src/app/api/**/route.ts`）

- 必ず `export const POST = route(endpoints.xxx, handler)`（JSON）か `export const POST = streamRoute(endpoints.xxx, handler)`（ストリーミング）の形で書く。
  `export async function GET`・再エクスポート・`export *` は使わない（テストが落ちる）
- 実装したら、**同じ変更で契約の `availability` を `"planned"` から `"available"` に変える**（テストが一致を検査する）
- ファイルの場所は契約のパスと一致させる（`{worldId}` → `[worldId]`）。ファイル名は `route.ts` だけ
- エラーは `throw new ApiError("NOT_FOUND", "日本語のメッセージ")`。投げてよいコードは契約の `errors` に書いたものだけ
- 入力の検証は `route()` がやる。ハンドラーの中で同じ検証を繰り返さない
- 他のプレイヤーのリソースは `NOT_FOUND` にする（存在を教えない）。契約の `player` に従ってCookieを扱う
- ストリーミングのハンドラーは、必ず終端イベント（`done` か `error`）で終える。AIを呼ぶときは `request.signal` を渡す（切断したらAIも止まる）
- Route Handler にはHTTPの変換だけを書き、処理の中身は `src/server/` に置く

### 3. 画面からAPIを呼ぶ

- 必ず `callApi(endpoints.xxx, …)` / `streamApi(endpoints.xxx, …)`（`src/lib/api/client.ts`）を使う。**`fetch("/api/…")` を直接書かない**、URLを文字列で書かない
- 型は契約から取る（`z.infer<typeof Persona>` など）。同じ形の型を画面側で再定義しない
- エラーは `ApiClientError` の `code` で分岐する。`STREAM_INTERRUPTED`（途中で切れた）と `INVALID_RESPONSE`（契約違反）も扱う
- `planned` のAPIはまだ呼べない。画面を先に作るときは、`AI_PROVIDER=mock` やテスト用の固定データで進める

### 4. AI（LLM）

- LLMは **`getWorldLineAi()`（`src/server/ai/provider.ts`）経由でしか使わない**。APIの実装から `gateway.ts` や `chat-completions.ts` を直接呼ばない
- LLMの出力は必ずスキーマで強制・検証する（`gateway.generateStructured(prompt, schema)`）。自由文をパースして使わない
- イベント候補は `buildSimulationOutputSchema()` で ID欄を実在IDに絞ったスキーマを使う
- **何が起きたかを決めるのはプログラム**（`src/lib/engine` の validate / select / apply）。AIに状態を直接書き換えさせない
- `AI_PROVIDER=mock` で動く状態を保つ。`WorldLineAi` にメソッドを足したら `mock.ts` にも実装し、`mock.test.ts` で契約を満たすことを確認する
- LLMの接続先は `config.ts` が決める：Groqは `GROQ_BASE_URL`、Geminiは `GEMINI_BASE_URL`、OpenAIは `OPENAI_BASE_URL`（どれもコードに固定）、LM Studioは `127.0.0.1` だけ。環境変数で別の接続先を指定できるような変更をしない
- `AI_PROVIDER` が groq・gemini・openai・lmstudio のどれでも動く状態を保つ。サービスごとの違い（スキーマの書き方・temperature・出力の上限の名前・使用量の受け取り方・store）は `config.ts` の `RequestProfile` だけで吸収し、APIの実装や `llm.ts` に漏らさない
- AIの制限時間・中断・作り直しの扱いは `gateway.ts` が持つ。呼び出し側で独自にリトライやタイムアウトを足さない

### 5. ドメイン（`src/lib/engine`）

- LLM・DB・Next.jsに依存しない純粋なTypeScriptに保つ（テストしやすくするため）
- 現実のユーザー（`Persona`）と、ゲーム内の主人公（`WorldState.protagonist`）を混ぜない。ゲーム内の出来事で Persona を書き換えない
- 本人が否定した人物像（`status: "rejected"`）を物語に使わない
- ターンの仕組み（行動の結果・時間の経過・世界の出来事・身近な人）は、[設計書](docs/superpowers/specs/2026-12-03-action-driven-turn-design.md) と [実装計画](docs/superpowers/plans/2026-12-03-action-driven-turn.md) に従う。行動の成否はプログラムが数値から抽選で決める。AIが判定してよいのは、自由入力が世界のルールに反するかだけで、反する場合はプログラムが抽選せずに失敗にする
- 数値（主人公の数値・信頼・親しさ）は0〜100の整数。適用するときに必ず丸める

### 6. セキュリティ

- `.env`、秘密鍵、VPSのIPアドレスをコミットしない。ログやテストにも書かない
- APIはプレイヤーに内部の状態（`WorldState`）をそのまま返さない。公開用の `PublicWorldState` を返す（伏線・事実の一覧・登場人物の知識・目的・記憶を含めない）
- ユーザーの入力を送ってよい外部サービスは **Groq・Google（Gemini API）・OpenAI だけ**（接続先は `config.ts` に固定）。ほかのサービスを足す・接続先を変えるときは、先に人間に確認する
- 送り先を足す・同意文を変えるときは、`src/lib/copy.ts` の同意文（送り先ごと）と `docs/product.md` を一緒に直し、`src/lib/consent.ts` の版を上げる（同意を取り直してもらう）
- APIキーは `.env` にだけ書く。ログ・エラーメッセージ・テストに出さない。LLMに送る内容やトークン数以外の使用状況をログに出さない
- VPSやSSHトンネルの設定（`scripts/ssh-tunnel.mts`、`docs/vps-setup.md`）を、人間の指示なしに変えない。`TUNNEL_VPS_VERIFIED` を勝手に `yes` にしない

## 作業の手順

1. 関係する `docs/` と `src/contracts/` を読む
2. （APIを作るなら）`npm run contract:status` で実装状況を確認する
3. 実装する。Next.js 16 のAPIは学習データと違うことがあるので、`node_modules/next/dist/docs/` を確認する
4. テストを書く（`*.test.ts`、Vitest）。ドメインのロジックとAPIの振る舞いは必ずテストする
5. 完了の条件をすべて満たしてから、終わったと報告する

## 完了の条件

```bash
npm run typecheck   # 型チェック（Next.jsのルート型も生成する）
npm run lint
npm test            # 契約とroute.tsの対応・openapi.jsonの鮮度もここで検査される
```

- すべて通ること。**テストを消したり、`skip` したり、期待値を実装に合わせて書き換えたりして通さない**
- 画面を変えたら、ブラウザで実際に動かして確認する
- 通らないまま終える場合は、何が通っていないかを正直に報告する

## コマンド

| コマンド | 内容 |
|---|---|
| `npm run dev` | 開発サーバー（127.0.0.1:3000）。Swagger UIは `/api-docs` |
| `npm run openapi` | 契約から `docs/openapi.json` を生成 |
| `npm run contract:status` | エンドポイントごとの実装状況 |
| `npm run db:migrate` | `prisma/schema.prisma` の変更からマイグレーションを作る |
| `npm run try:simulation` | 実機のLLM（`AI_PROVIDER` の設定先）でイベント候補の生成を試す |
| `npm run try:turn -- <normal\|heavy\|streak>` | 実機のLLMで1ターン（`runTurn`）を固定のケースで動かし、使用量・429・時間を測る |
| `npm run try:setup` | 実機のLLMで、人物像の推測 → 世界線の提案 → 初期の世界を順に動かし、契約と検証を通るかを確かめる |

## コーディング規約

- コメント・エラーメッセージ・UIの文言は日本語
- `any` を使わない。外部から来た値は zod で検証してから使う
- 既存のファイルの書き方に合わせる。関係ない部分のリファクタリングや整形をしない
- 新しいライブラリを入れる前に人間に確認する

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
