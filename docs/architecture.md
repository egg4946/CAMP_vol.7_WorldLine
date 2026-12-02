# 構成

## 全体

```
ブラウザ ─ https://egghifuazu.me ─ VPS(Caddy) ─ SSHリバーストンネル ─┐
                                                                    ▼
                         ホストのPC: Next.js(127.0.0.1:3000) ─ PostgreSQL(Docker, 127.0.0.1:5433)
                                         │
                                         └─ Groq（LLM、HTTPS） ← 展示当日だけ LM Studio(127.0.0.1:1234) に切り替える可能性あり
```

| 役割 | 技術 |
|---|---|
| 画面・API | Next.js 16（App Router, Route Handlers）/ TypeScript |
| UI | Tailwind CSS 4 + shadcn/ui |
| 契約 | zod → OpenAPI 3.1（zod-openapi）→ Swagger UI（/api-docs） |
| LLM | Groq（OpenAI互換API、`fetch` で直接呼ぶ）。予備としてLM Studio（同じOpenAI互換API、Qwen3.5 9B）。`AI_PROVIDER` で切り替える |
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
    ai/llm.ts           本物のLLM実装（groq / lmstudio 共通）
    ai/mock.ts          固定データの実装（AI_PROVIDER=mock）
    ai/gateway.ts       LLMとの通信の管理（構造化出力・ストリーミング・待ち行列・制限時間・作り直し）
    ai/chat-completions.ts  OpenAI互換APIとの通信（1回の要求・SSE）
    ai/json-schema.ts   zod → 生成用のJSON Schema（Groqのstrict向けの変換）
    ai/config.ts        AIの設定（プロバイダーごとの接続先）
    simulation/         プロンプト
    db.ts               Prisma Client
prisma/                 DBスキーマとマイグレーション
docs/openapi.json       生成物（手で編集しない）
```

依存の向き：`app/api` → `server/*` → `contracts` → `lib/engine`。`lib/engine` は何にも依存しない。`contracts` は `lib/engine` のドメイン型（と zod）だけに依存する。どちらもサーバー専用のコードを含まないので、画面からも使える。
ただし `contracts/openapi.ts`（zod-openapi）と `contracts/route-scan.ts`（Node.js・TypeScript）は生成・検査用のツールで、画面やAPIの実行時には使わない。

## 1ターンの流れ（advanceWorldNode）

```
1. 入力の検証（契約）・世界線とターンの存在確認・選択肢の確認
2. AI呼び出し①  proposeEvents      … 次に起こり得る出来事の候補（3〜4件）
3. プログラム     validateCandidate … 存在しないID・知る経緯のない知識・否定された人物像を弾く
                  selectEvent       … S = 0.35P + 0.30C + 0.20N + 0.15T（P〜Tは computeScores が候補の中身から計算。AIの自己評価は使わない）、上位から重み付きランダム
                  applyEvent        … 許可された変更（WorldEffect）だけを状態に適用
4. AI呼び出し②  narrateTurn        … 物語をストリーミングで描写
5. AI呼び出し③  proposeChoices     … 次の選択肢（自分らしい／意外）
6. 新しいターン（WorldNode）を保存して done を送る
```

AIは「候補を出す」「文章にする」だけ。何が起きたかを決めるのはプログラム。

## データ

- `Player`：匿名（Cookie `wl_player`）。MVPでは認証なし
- `Persona` / `PersonaFact`：現実のユーザー。本人入力（user）とAI推測（ai_inference）を区別し、否定（rejected）も残す
- `World`：1つの世界線（premise）
- `WorldNode`：1ターン。`state`（WorldStateのJSON）と `parentId` で分岐の木を作る

ゲーム内で主人公が大学を辞めても、Persona（現実のユーザー）は変えない。
