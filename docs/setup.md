# 開発環境の作り方

役割は2つ。

- **ホスト**：LM Studioを動かすPC（DBとNext.jsも動かし、公開もここから行う）
- **相方**：LM Studioを動かさない。開発中は固定データ（mock）か、VPS経由でホストのLM Studioを使う

## 共通（ホスト・相方とも）

必要なもの：Git、**Node.js 24（LTS）**（26も可。25は非対応）、Docker Desktop、OpenSSHクライアント（Windows 10/11は標準。`ssh -V` で確認）、GitHubアカウント（リポジトリに招待済み）

```powershell
git clone https://github.com/egg4946/CAMP_vol.7_WorldLine.git
cd CAMP_vol.7_WorldLine
npm install
copy .env.example .env        # Mac/Linuxは cp .env.example .env
npm run db:up                  # PostgreSQLを起動（Docker Desktopを先に起動しておく）
npm run db:migrate:deploy      # テーブルを作る
npm run dev                    # http://127.0.0.1:3000
```

確認：

- http://127.0.0.1:3000/api-docs … Swagger UI（APIの契約）
- http://127.0.0.1:3000/api/system/health … AIの接続状態
- `npm run typecheck && npm run lint && npm test` … すべて通ること

AIツール（Claude Code / Codex / Cursor など）を使う場合、ルールは `AGENTS.md` に書いてある（Claude Codeは `CLAUDE.md` 経由で読む）。

## 相方：LM Studioなしで開発する（まずはこれ）

`.env` を次のようにする。

```
AI_PROVIDER=mock
```

AIの処理が、契約どおりの固定データを返すようになる（`/api/system/health` は `"aiProvider":"mock"`）。画面・API・DBの開発はこれで進められる。

## 相方：ホストのLM Studioを使う

### 1. SSH鍵を作ってホストに送る（最初の1回）

```powershell
ssh-keygen -t ed25519 -f $HOME\.ssh\worldline_dev -C worldline-dev
```

（Mac/Linuxは `ssh-keygen -t ed25519 -f ~/.ssh/worldline_dev -C worldline-dev`）
パスフレーズは任意。

- できた **`worldline_dev.pub`（公開鍵）のファイル** をホストに送る。**`.pub` が付いていない方（秘密鍵）は絶対に送らない。**
- 次のコマンドで表示される `SHA256:…` の指紋を、ホストと **通話など別の手段で読み合わせる**（ホストが受け取ったファイルが本物か確かめるため）：

  ```powershell
  ssh-keygen -lf $HOME\.ssh\worldline_dev.pub
  ```

ホストがVPSに登録したら（[vps-setup.md](vps-setup.md)）、次へ。

### 2. `.env` を設定する

```
AI_PROVIDER=lmstudio
TUNNEL_SSH_KEY=C:\Users\<あなた>\.ssh\worldline_dev
TUNNEL_SSH_HOST=worldline-dev@<VPSのIPアドレス（ホストに聞く）>
```

### 3. つなぐ

ホストに `npm run llm:share` を動かしてもらった状態で、**別のターミナル**で：

```powershell
npm run llm:connect
```

自分のPCの `127.0.0.1:1234` がホストのLM Studioにつながる。`/api/system/health` が `"lmStudio":"MODEL_LOADED"` になればOK。
（自分のPCでLM Studioを1234番で動かしていると衝突するので止めておく）

**初回接続**では次のように聞かれる：

```
The authenticity of host '<VPSのIP>' can't be established.
ED25519 key fingerprint is SHA256:xxxxxxxx...
Are you sure you want to continue connecting (yes/no/[fingerprint])?
```

表示された `SHA256:…` が、**ホストから別の手段で教わったVPSのホスト鍵の指紋と完全に一致するときだけ** `yes` と入力する。
一致しない・教わっていない場合は `no` で止め、ホストに確認する（なりすましたサーバーに接続しないため）。

## ホスト：LM Studioを動かす

```powershell
lms server start --port 1234                                   # 127.0.0.1だけで待ち受ける
lms load qwen_qwen3.5-9b --context-length 16384 --gpu max -y
```

LM Studioの `Serve on Local Network` は **オフのまま**（外部に公開しない）。

> **`llm:share` と `tunnel` は、[vps-setup.md](vps-setup.md) の確認をすべて終えてから使う。**
> 確認が済むまでは、`.env` が `TUNNEL_VPS_VERIFIED=no` のままなので起動しない。

| やること | コマンド（別ターミナルで動かしっぱなし） |
|---|---|
| 相方にLLMを使わせる | `npm run llm:share` |
| 公開する（デモ・ユーザーテスト） | `npm run build && npm run start` してから `npm run tunnel` |

`npm run tunnel` は開発サーバー（`npm run dev`）を公開しないこと。
ホストと相方の開発サーバーは、同じLM Studioを共有する。アプリ側の待ち行列はサーバーごとなので、同時に使うと順番待ちはLM Studio側で起きる（応答が遅くなる）。

`.env`（ホスト）：

```
TUNNEL_SSH_KEY=<VPSのrootの鍵>
TUNNEL_SSH_HOST=root@<VPSのIPアドレス>
```

## 困ったとき

| 症状 | 確認すること |
|---|---|
| health が `UNREACHABLE` | ホスト：LM Studioのサーバーが起動しているか。相方：`llm:connect` と、ホストの `llm:share` が動いているか |
| health が `MODEL_NOT_LOADED` | ホストで `lms ps` を見て、モデルをロードする |
| health が `MODEL_NOT_FOUND` | `LM_STUDIO_MODEL_ID` が `qwen_qwen3.5-9b` か（`lms ls` の名前と一致させる） |
| health が `MODEL_LOADED` なのに生成に失敗する | health は接続とロード状態しか見ない。`npm run try:simulation` で実際に生成を試す |
| `llm:share` / `tunnel` が「VPSの安全確認が済んでいない」で止まる | 正常な動作。[vps-setup.md](vps-setup.md) を終えてから `.env` を `TUNNEL_VPS_VERIFIED=yes` にする |
| `llm:connect` が `Permission denied (publickey)` | 公開鍵がVPSに登録されているか。`TUNNEL_SSH_KEY` が秘密鍵（.pubでない方）のパスか |
| `llm:connect` が `Address already in use` | 自分のPCで1234番を使っているもの（LM Studioなど）を止める |
| `npm run db:up` が失敗 | Docker Desktopが起動しているか |
| `npm test` で openapi.json のテストが落ちる | `npm run openapi` を実行してコミットする |
