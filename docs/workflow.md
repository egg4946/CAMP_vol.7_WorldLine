# 開発の進め方

## ブランチとPR

- `main` に直接pushしない。必ずブランチを切ってPRを出す
- ブランチ名：`feat/…`（機能）、`fix/…`（修正）、`docs/…`（ドキュメント）、`chore/…`（設定など）
- 1つのPRは1つの目的。大きくなりそうなら分ける
- PRは **CIが通ってから**、もう一人がレビューしてマージする
- **契約（`src/contracts/`）を変えるPRは、必ず相手のレビューを受ける**（両方の作業に影響するため）

## コミット

- メッセージは `種類: 何をしたか`（日本語でよい）。例：`feat: 人物像の作成APIを実装`
- `.env`・秘密鍵・VPSのアドレスはコミットしない（`.env` は `.gitignore` 済み）
- 生成物（`docs/openapi.json`）は、契約を変えたら再生成して **一緒に** コミットする

## 完了の条件（PRを出す前に）

```powershell
npm run typecheck
npm run lint
npm test
```

すべて通ること。画面を変えたら、実際にブラウザで動かして確認すること。
AIの出力に関わる変更は、`AI_PROVIDER=groq` で実機でも確認すること（`npm run try:simulation` など）。展示の前には `AI_PROVIDER=lmstudio` でも確認する（[setup.md](setup.md)）。

## AIツールを使うとき

- AIに作業させる前に、**`AGENTS.md` を読ませる**（Claude Codeは自動で読む）
- AIが書いたコードも、自分で読んで理解してからPRに出す
- 「契約を勝手に変える」「テストを消して通す」変更が入っていないか、差分を必ず確認する
