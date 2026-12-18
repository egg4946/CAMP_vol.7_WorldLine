# 構成

## 全体

```
ブラウザ ─ https://egghifuazu.me ─ VPS(Caddy) ─ SSHリバーストンネル ─┐
                                                                    ▼
                         ホストのPC: Next.js(127.0.0.1:3000) ─ PostgreSQL(Docker, 127.0.0.1:5433)
                                         │
                                         └─ クラウドLLM（Groq / Gemini / OpenAI、HTTPS）か LM Studio(127.0.0.1:1234)。AI_PROVIDER で切り替える
```

| 役割 | 技術 |
|---|---|
| 画面・API | Next.js 16（App Router, Route Handlers）/ TypeScript |
| UI | Tailwind CSS 4 + shadcn/ui |
| 契約 | zod → OpenAPI 3.1（zod-openapi）→ Swagger UI（/api-docs） |
| LLM | Groq・Gemini（OpenAI互換API）・OpenAI・LM Studio。どれもOpenAI互換のAPIを `fetch` で直接呼ぶ。`AI_PROVIDER` で切り替え、違いは `config.ts` の `RequestProfile` で吸収する。展示は Gemini 3.8 Flash か GPT-6 Luna（[設計書](superpowers/specs/2026-12-19-cloud-llm-design.md)） |
| DB | PostgreSQL 16 + Prisma 7 |
| テスト | Vitest |

## ディレクトリと責任

```
src/
  contracts/          ★契約（正本）。APIとAI出力の形はここだけで決める
    endpoints.ts        APIエンドポイントの一覧
    schemas.ts          リクエスト・レスポンスの形
    errors.ts           エラーコードとHTTPステータス
    ai.ts               LLMに出力させるJSONの形
    openapi.ts          契約 → OpenAPI の生成
  app/
    api/**/route.ts     API。必ず route()/streamRoute() で契約に結びつける
    api-docs/           Swagger UI
    (その他)            画面
  lib/
    engine/             世界シミュレーションのコア（LLMに依存しない純粋なTypeScript）
    api/client.ts       画面からAPIを呼ぶクライアント（契約で検証）
  server/               サーバー専用（画面から import しない）
    http/route.ts       契約どおりのRoute Handlerを作るヘルパー
    ai/port.ts          AI処理の入口（WorldLineAi）
    ai/llm.ts           本物のLLM実装（groq / gemini / openai / lmstudio 共通）
    ai/mock.ts          固定データの実装（AI_PROVIDER=mock）
    ai/gateway.ts       LLMとの通信の管理（構造化出力・ストリーミング・待ち行列・制限時間・作り直し）
    ai/chat-completions.ts  OpenAI互換APIとの通信（1回の要求・SSE）
    ai/json-schema.ts   zod → 生成用のJSON Schema（strict向けの変換。null を含む列挙の書き方はサービスごと）
    ai/config.ts        AIの設定（プロバイダーごとの接続先）
    simulation/         プロンプト（prompts.ts）と1ターンの組み立て（turn.ts の runTurn）
    db.ts               Prisma Client
prisma/                 DBスキーマとマイグレーション
docs/openapi.json       生成物（手で編集しない）
```

依存の向き：`app/api` → `server/*` → `contracts` → `lib/engine`。`lib/engine` は何にも依存しない。`contracts` は `lib/engine` のドメイン型（と zod）だけに依存する。どちらもサーバー専用のコードを含まないので、画面からも使える。
ただし `contracts/openapi.ts`（zod-openapi）と `contracts/route-scan.ts`（Node.js・TypeScript）は生成・検査用のツールで、画面やAPIの実行時には使わない。

## 1ターンの流れ（advanceWorldNode）

詳しくは [設計書](superpowers/specs/2026-12-03-action-driven-turn-design.md)（5章）。1〜6は `runTurn`（`src/server/simulation/turn.ts`）が組み立てる（[実装計画](superpowers/plans/2026-12-03-action-driven-turn.md)。実装済み）。0と7（開始前の確認・保存・`done`）はAPIの実装が受け持つ。
実機で1ターンを試すときは `npm run try:turn -- normal`（ふつうのターン）・`-- heavy`（いちばん重いターン）・`-- streak`（続けて何ターン遊べるか）。

```
0. 入力の検証（契約）・持ち主・世界線と親ターン・選択肢・requestId の重複を確認（ストリームを始める前）
1. 行動の形      選択肢 → その行動の形を検証して使う（AIを呼ばない）
                 自由入力 → AI interpretAction（行動の形＋世界のルールに反するか）
2. 行動の結果    プログラムが数値（主人公の数値・相手の信頼・やり方）から成功確率を出し、抽選 → action_resolved
3. 時間の経過    timeSkip の分、日付の順に数値の小さな変化をプログラムだけで計算（AIを呼ばない）
4. 世界の出来事  ときどき：プログラムが起こすか・タネ（カテゴリ・人物・伏線）・起きる日を決める
                 → 起きた日の状態で AI proposeEvents（1〜2件）→ validateCandidate → selectEvent → 適用 → event_selected
                 決断が必要なら、そこで時間を止めて pendingDecision に残す
5. AI narrateTurn     … 行動の結果・時間の経過・世界の出来事をまとめて描写（ストリーミング）
6. AI proposeChoices  … 次の選択肢（行動の形つき）
7. 新しいターン（WorldNode）を保存してから done を送る（状態は公開用の PublicWorldState で返す）
```

AIは「自由入力の読み替え」「タネに沿った出来事を書く」「文章にする」「選択肢を出す」だけ。何が起きたか・成否はプログラムが決める。

## データ

- `Player`：匿名（Cookie `wl_player`）。MVPでは認証なし
- `Persona` / `PersonaFact`：現実のユーザー。本人入力（user）とAI推測（ai_inference）を区別し、否定（rejected）も残す。身近な人（`people`、呼び名だけ）も持つ
- `World`：1つの世界線（premise）
- `WorldNode`：1ターン。`state`（内部の WorldState のJSON。APIでは公開用の PublicWorldState に変換して返す）と `parentId` で分岐の木を作る。`requestId` で再送を見分ける

ゲーム内で主人公が大学を辞めても、Persona（現実のユーザー）は変えない。
