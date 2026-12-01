# WorldLine

**自分はひとり。人生は無限。**
現実の自分を主人公に、ありえない出来事が起きたあとの人生をAIがシミュレーションするゲーム（CAMP vol.7 / 2026-12-20 発表）。

> 現実の自分 × 非現実的な出来事 × リアルなその後の人生

## 構成

```
ブラウザ → https://egghifuazu.me
        → VPSのCaddy（127.0.0.1:3001）
        → SSHリバーストンネル（npm run tunnel）
        → 自宅PCのNext.js（127.0.0.1:3000）
        → 同じPCのLM Studio（127.0.0.1:1234）※外部公開しない
                └ PostgreSQL 16（Docker, 127.0.0.1:5433）
```

| 役割 | 技術 |
|---|---|
| 画面・API | Next.js 16（App Router）/ TypeScript |
| UI | Tailwind CSS 4 + shadcn/ui |
| LLM | LM Studio（`@lmstudio/sdk`）。zodスキーマ → JSON Schemaで構造化出力 |
| 世界シミュレーション | `src/lib/engine`（LLMに依存しない純粋なTypeScript）+ Vitest |
| DB | PostgreSQL 16 + Prisma 7 |

### 1ターンの流れ

1. **LLM呼び出し①**：世界の状態からイベント候補を複数生成（`SimulationOutput`）
2. **プログラム**：候補を検証（`validateCandidate`）→ スコア `S = 0.35P + 0.30C + 0.20N + 0.15T` で上位から重み付き選択（`selectEvent`）→ 状態に適用（`applyEvent`）
3. **LLM呼び出し②**：確定したイベントを物語として描写（ストリーミング）し、次の選択肢を提示

## ディレクトリ

```
src/
  app/                 画面とRoute Handlers（api/system/health = LM Studio接続確認）
  lib/engine/          ドメイン型（schema.ts）・検証・スコア・状態適用 ← コア
  server/ai/           LM Studio接続（gateway.ts）・待ち行列（queue.ts）・設定
  server/db.ts         Prisma Client
prisma/                スキーマとマイグレーション
scripts/tunnel.ps1     公開用SSHリバーストンネル（自動再接続）
```

## セットアップ（自宅PC / Windows）

```powershell
npm install
copy .env.example .env   # TUNNEL_* などを実際の値に書き換える
npm run db:up            # PostgreSQLを起動（Docker Desktopが必要）
npm run db:migrate:deploy
npm run dev              # http://127.0.0.1:3000
```

LM Studio（CLIでも可）：

```powershell
lms server start --port 1234          # 127.0.0.1だけで待ち受ける
lms load qwen_qwen3.5-9b --context-length 16384 --gpu max -y
```

`http://127.0.0.1:3000/api/system/health` が `CONNECTED` になれば接続OK。
`npm run try:simulation -- 5` で、イベント候補の生成→検証→選択を実機で5回試せる。

## 公開（デモ・ユーザーテスト）

```powershell
npm run build
npm run start            # 127.0.0.1:3000
npm run tunnel           # 別ターミナル。切れても自動で再接続
```

VPS側（Caddy）は `egghifuazu.me { reverse_proxy 127.0.0.1:3001 }` のままでよい。

## コマンド

| コマンド | 内容 |
|---|---|
| `npm run dev` | 開発サーバー |
| `npm test` | Vitest |
| `npm run typecheck` / `npm run lint` | 型チェック / ESLint |
| `npm run db:migrate` | スキーマ変更をマイグレーションとして作成・適用 |
