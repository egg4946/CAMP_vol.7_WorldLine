# WorldLine

**自分はひとり。人生は無限。**
現実の自分を主人公に、ありえない出来事が起きたあとの人生をAIがシミュレーションするゲーム（CAMP vol.7 / 2026-12-20 発表）。

> 現実の自分 × 非現実的な出来事 × リアルなその後の人生

## はじめに読むもの

| | |
|---|---|
| 企画 | [docs/product.md](docs/product.md) |
| 環境構築 | [docs/setup.md](docs/setup.md) |
| 進め方（ブランチ・PR） | [docs/workflow.md](docs/workflow.md) |
| 構成 | [docs/architecture.md](docs/architecture.md) |
| API契約 | [docs/api.md](docs/api.md)（詳細は `npm run dev` → http://127.0.0.1:3000/api-docs） |
| AIツール向けのルール | [AGENTS.md](AGENTS.md) |

## クイックスタート

```powershell
npm install
copy .env.example .env    # LM Studioが無ければ AI_PROVIDER=mock にする
npm run db:up
npm run db:migrate:deploy
npm run dev               # http://127.0.0.1:3000
```

## 構成（概要）

```
ブラウザ → https://egghifuazu.me → VPS(Caddy) → SSHリバーストンネル
        → ホストのNext.js(127.0.0.1:3000) → LM Studio(127.0.0.1:1234) / PostgreSQL
```

API契約の正本は `src/contracts/`。OpenAPI（`docs/openapi.json`）とSwagger UIはそこから自動生成し、サーバー・画面の両方が実行時に契約で検証する。
契約には実装予定のAPIも含まれる（Swaggerでは【未実装】と表示）。今使えるAPIは `npm run contract:status` で確認する（現在は health のみ）。
何がテストで保証され、何がされないかは [docs/api.md](docs/api.md) の「何が保証されているか」を参照。

## コマンド

| コマンド | 内容 |
|---|---|
| `npm run dev` | 開発サーバー |
| `npm run typecheck` / `npm run lint` / `npm test` | 型チェック / ESLint / テスト（PR前に必ず） |
| `npm run openapi` | 契約から `docs/openapi.json` を生成 |
| `npm run contract:status` | APIの実装状況 |
| `npm run db:migrate` | DBスキーマの変更をマイグレーションにする |
| `npm run try:simulation` | LM Studioの実機でイベント生成を試す |
| `npm run llm:share` / `npm run llm:connect` | ホストのLM Studioを相方と共有する（[setup.md](docs/setup.md)） |
| `npm run tunnel` | 公開（デモ・ユーザーテスト時のみ） |
