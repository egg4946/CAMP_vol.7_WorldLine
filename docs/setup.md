# 開発環境の作り方

LLMは **Groq（クラウド）** を使う。ホストも相方も、`.env` にAPIキーを書くだけで実機のLLMを使える。
展示当日だけ、ホストのPCの **LM Studio（ローカル）** に切り替える可能性がある（[下の手順](#展示当日にlm-studioへ切り替える)）。

- **ホスト**：DBとNext.jsを動かし、公開もここから行うPC
- **相方**：自分のPCで開発する。LLMはGroqか固定データ（mock）

## 共通（ホスト・相方とも）

必要なもの：Git、**Node.js 24（LTS）**（26も可。25は非対応）、Docker Desktop、GitHubアカウント（リポジトリに招待済み）

```powershell
git clone https://github.com/egg4946/CAMP_vol.7_WorldLine.git
cd CAMP_vol.7_WorldLine
npm install
copy .env.example .env        # Mac/Linuxは cp .env.example .env
npm run db:up                  # PostgreSQLを起動し、使えるようになるまで待つ（Docker Desktopを先に起動しておく）
npm run db:migrate:deploy      # テーブルを作る
npm run dev                    # http://127.0.0.1:3000
```

確認：

- http://127.0.0.1:3000/api-docs … Swagger UI（APIの契約）
- http://127.0.0.1:3000/api/system/health … AIの接続状態
- `npm run typecheck && npm run lint && npm test` … すべて通ること（先に下の「テスト用のDB」を用意する）

### テスト用のDB

`npm test` のうちAPIのテストは本物のDBを使い、テスト用のプレイヤーや人物像を作って残す。
アプリ用のDB（`DATABASE_URL`）を汚さないよう、テストは **テスト専用のDB**（`TEST_DATABASE_URL`）だけを使う（`DATABASE_URL` は使わない）。

```powershell
# .env に TEST_DATABASE_URL を書く（.env.example の値をそのまま使える）
npm run db:test:prepare        # テスト用のDBを作り、マイグレーションを当てる（何度実行してもよい）
```

- マイグレーションが増えたら（`prisma/migrations` が変わったら）もう一度 `npm run db:test:prepare` を実行する
- `TEST_DATABASE_URL` が無いと、DBを使うテストは「TEST_DATABASE_URL が必要です」で失敗する（スキップはしない）。DBを使わないテストはそのまま動く
- `TEST_DATABASE_URL` が `.env` の `DATABASE_URL` と同じDBを指していると、テストは止まる（アプリ用のDBを間違って指定するのを防ぐ）
- CIは環境変数で `TEST_DATABASE_URL` を渡している（`.github/workflows/ci.yml`）

AIツール（Claude Code / Codex / Cursor など）を使う場合、ルールは `AGENTS.md` に書いてある（Claude Codeは `CLAUDE.md` 経由で読む）。

## LLMなしで開発する（まずはこれ）

`.env` を次のようにする。

```
AI_PROVIDER=mock
```

AIの処理が、契約どおりの固定データを返すようになる（`/api/system/health` は `"aiProvider":"mock"`）。画面・API・DBの開発はこれで進められる。

## Groqを使う

### 1. APIキーを用意する（最初の1回）

- APIキーは https://console.groq.com/keys で作る。2人で同じ組織（Organization）を使う場合、無料枠の上限は **2人の合計** で数えられる
- **組織の Data Controls で Zero Data Retention（ZDR）をオンにする**（入力を一時ログにも残さないため。[product.md](product.md) のプライバシーを参照）
- 実際の上限は https://console.groq.com/settings/limits で確認する

APIキーは `.env` にだけ書く。チャット・Issue・コミット・スクリーンショットに貼らない。

### 2. `.env` を設定する

```
AI_PROVIDER=groq
GROQ_API_KEY=<あなたのAPIキー>
GROQ_MODEL_ID=openai/gpt-oss-120b
```

`/api/system/health` が `"llm":"READY"` になればOK。生成まで確かめるときは `npm run try:simulation`（トークンを使う）。

### 無料枠について

`openai/gpt-oss-120b`・`qwen/qwen3.8-27b` の無料枠は、組織ごとに **30回/分・1,000回/日・8,000トークン/分・200,000トークン/日**（2026-12時点の公式の表。実際の値は上のLimitsページで確認）。
いちばん効くのは **8,000トークン/分**。1回の呼び出しで何トークン使うかは、サーバーのログ（`AI使用量（…）: 入力 …（キャッシュ …） / 出力 … トークン`）で分かる。
上限に当たると、APIは `AI_BUSY`（429）を返す（自動ではリトライしない）。

上限の計算で気をつけること：

- Groqは、呼び出す前に使用量を見積もって（エラーの `Requested`）上限と比べる。見積もり方は公開されておらず、計測では「入力＋出力の上限」とは一致しなかった。出力の上限（`AI_STRUCTURED_MAX_TOKENS`）は、実際の出力（約900〜1,500）に余裕を持たせた2,048にしておく
- `AI_REASONING_EFFORT=low`（gpt-oss）で、推論に使うトークンが大きく減る
- プロンプトキャッシュに乗った入力（ログの「キャッシュ」）は上限に数えられない、とGroqは説明している。ただし gpt-oss-120b では、計測した範囲ではキャッシュに乗らなかった（0）

### 1ターンの使用量（計測）

`npm run try:turn` で、1ターンを固定のケースで動かして測る（設計書 6.9）。以下は Groq 向けで、`.env` は `AI_REASONING_EFFORT=low`・`AI_STRUCTURED_MAX_TOKENS=2048`。

```powershell
npm run try:turn -- normal 3 65   # ふつう：選択肢から・世界の出来事なし。各ターンの間を65秒あける
npm run try:turn -- heavy 3 65    # いちばん重い：自由入力・世界の出来事あり
npm run try:turn -- streak        # 間をあけずに交互に続け、最初の429で止める
```

- 呼び出しごとに「1回目」「作り直しを含む合計」「不明（429などで返らなかった）」の使用量・作り直しの回数・所要時間が出る。429ならログの利用上限の数字（`要求`）も出る
- 目安：`normal` は1ターン約2,500〜3,000、`heavy` は約6,000以下。超えたら、どの呼び出しが重いかを記録し、プロンプトに入れる情報を減らす

計測結果（2026-12-05、`openai/gpt-oss-120b`、各ケース3回・ターンの間65秒。作り直しは0回）：

| ケース | 1ターンの使用量（1回目の合計） | 呼び出しごと（1回目、入力＋出力） | 429 | 1ターンの所要時間 |
|---|---|---|---|---|
| normal | 2,852〜2,874（目安 2,500〜3,000 に **収まる**） | narrateTurn・proposeChoices の2回 | なし | 約2.3〜2.9秒 |
| heavy | 6,357〜6,582（目安 6,000 以下を **少し超える**） | interpretAction 898〜913 / proposeEvents 2,562〜2,612 / narrateTurn 1,166〜1,254 / proposeChoices 1,698〜1,806 | なし | 約3.9〜6.2秒 |
| streak | 続けて遊べたのは **1ターン**（1ターン目 normal 2,910 → 2ターン目 heavy の4回目の呼び出しで429） | — | TPM：上限 8,000 / 使用 6,333 / 要求 1,786 | — |

- 減らす前（同じ日の最初の計測）は normal 3,168〜3,817、heavy 7,538〜7,677。プロンプトを短くし、世界の出来事は1件・選択肢は3件・描写は300〜450字にして、原因に使える出来事のIDを直近に絞った
- いちばん重いのは proposeEvents（約2,600）。そのうち出力の形（JSON Schema）だけで約1,000、効果の種類の一覧がその約6割（1種類あたり約55）。効果の種類を減らすと軽くなるが、AIが世界に起こせる変化も減る
- **8,000トークン/分の上限では、normal と heavy を1分以内に続けると429になる**（合計約9,300）。展示で続けて遊ぶには、ターンの間に時間を置く（描写を読む時間）か、LM Studio に切り替える
- **実際に画面から遊ぶと、世界の出来事が起きるターンは1分あけても429になる**（2026-12-14、J-2）。作った世界は `try:turn` の固定のケースより大きく、入力が増える（proposeEvents 3,152〜3,280、proposeChoices 約2,000）。自由入力＋世界の出来事のターンでは、interpretAction 1,264 → proposeEvents 3,859 → narrateTurn 1,843 のあと、proposeChoices（要求 2,916）が「使用 5,945」で断られた。画面は `AI_BUSY` を出し、「もう一度」は抽選をやり直すので、出来事の起きない抽選になるまで先へ進めない。世界の出来事の無いターンは約4,000で、1分あければ通る
- 計測の前に、主人公が知っている事実が1件だけのとき proposeChoices が毎回 `json_validate_failed` になる不具合を直した（Groqのstrictが「値が1件の、null も取れる列挙」を検証できないため。`src/server/ai/json-schema.ts`）

### 人物像から初期の世界まで（計測）

`npm run try:setup` で、人物像の推測 → 世界線の提案 → 初期の世界を順に動かす（プレイヤー1人の最初に1回ずつ呼ばれる処理）。

計測結果（2026-12-05、`openai/gpt-oss-120b`、5回・間を約65秒。レビューの指摘を直したあとのもの）：

| 呼び出し | 使用量（入力＋出力。成功した回の1回目） | 所要時間 | 作り直し・失敗 |
|---|---|---|---|
| inferPersonaFacts | 784〜1,009 | 約1.1〜1.9秒 | なし |
| proposeWorldSetup | 1,240〜1,325 | 約1.4〜2.0秒 | なし |
| createInitialWorld | 3,292〜3,679 | 約3.3〜3.8秒 | 5回中1回：1回目が Groq の `json_validate_failed`、作り直しの2回目が429（TPM）で失敗 |
| 合計（成功した4回） | 約5,300〜6,000 | — | — |

- 使用量は、ゲートウェイのログで分かった分だけの小計。失敗した回（429・`json_validate_failed`）の試行は使用量が返らないので含まない（その回の表示は「分かっている分 0（ほかに不明 2件）」）
- 成功した4回は、3つすべてが契約と検証を通り、提案はそのまま作成リクエストに渡せ、最初の選択肢はすべて文言どおりに実行できた
- 初期の世界のプロンプトに「人物を1人以上」「話す・打ち明ける・助ける・対立するは相手が必須、打ち明けるは主人公が知っている事実も必須」「自分らしい・意外を1件以上ずつ」を書く前は、自作の検証で弾かれる回があった（7回中2回の作り直しと1回の失敗）。書いたあとの5回では0回
- Groq の `json_validate_failed` の原因は分かっていない。3つを続けて呼ぶと合計約5,300〜6,000トークンなので、作り直しが1回入ると8,000トークン/分を超えやすい（実際の画面では、推測と世界線の作成の間に人の操作が入る）

## 展示：課金したクラウドLLM（Gemini・OpenAI）を使う

2026-12-19 に、展示は課金したクラウドLLMを使うと決めた。第一候補は **Gemini 3.8 Flash**、比較対象は **GPT-6 Luna**。どちらにするかは下の確認で決める（[設計書](superpowers/specs/2026-12-19-cloud-llm-design.md)）。

**決定（2026-12-19）：展示は GPT-6 Luna（`AI_PROVIDER=openai`）。** どちらも前払い（最低 $5）で、両方に入れると総額1,000円を超えるため、OpenAI だけに $5 を入れた。Gemini の課金と読み比べはしていない。`try:probe` と、本番ビルドの画面で初期設定から1ターン目まで動くことを確かめた（費用は合わせて約0.5円）。

### 予算

- **課金した時点から、測定・リハーサル・展示当日まで全部込みで総額1,000円**（1ドル150円）
- 測定に使ってよいのは Gemini 150円・OpenAI 50円まで。測定スクリプトは `.measure/ai-budget.json`（コミットしない）にサービスごとの累計を記録し、足りなければ送らない。記録を共有するので、測定は同時に実行せず、1つずつ終えてから次を始める
- 1プレイ（初期設定＋5ターン）の目安：Gemini 年内 約7円・1月以降 約15円、Luna 約1円
- 負荷試験（30人同時）は費用がかかるのでしない。同時に遊べるかは、各社の管理画面の利用上限（1分あたりの回数・トークン）を見て判断する。30人なら1分あたり約120回・約36万トークンが目安

### 1. APIキーを用意する（人間の作業）

- **Google**：Google AI Studio で、**課金を有効にしたプロジェクト**のAPIキーを作る。無料枠のキーは使わない（入力が製品の改善に使われ、人が読むことがある）
- **OpenAI**：管理画面でクレジットを入れてからAPIキーを作る
- 両方で、使う金額の上限か通知を設定する
- 両方の利用上限（1分あたりの回数・トークン）を確かめる
- キーは `.env` にだけ書く（チャットやコミットに出さない）
- Gemini API は18歳未満が利用する可能性の高いアプリでは使えない（規約）。展示・公開URLとも18歳未満の利用は見込まない（2026-12-19 の判断）

### 2. `.env` を設定する

```
AI_PROVIDER=gemini            # Luna なら openai
GEMINI_API_KEY=（キー）
GEMINI_MODEL_ID=gemini-3.8-flash
GEMINI_REASONING_EFFORT=low
OPENAI_API_KEY=（キー）
OPENAI_MODEL_ID=gpt-6-luna
OPENAI_REASONING_EFFORT=low
AI_MAX_CONCURRENCY=10
AI_MAX_QUEUE=30
AI_STRUCTURED_MAX_TOKENS=4096
```

- Gemini・OpenAI には temperature を送らない（Gemini 3.8 の移行ガイドの指示。Luna も条件をそろえる）。OpenAI には `store: false` を必ず送る
- `AI_STRUCTURED_MAX_TOKENS`：OpenAI の `max_completion_tokens` は見える出力と推論の**合計**の上限なので、2048 では足りないことがある。4096 から始める
- `AI_MAX_CONCURRENCY`・`AI_MAX_QUEUE`：Groq の無料枠向けの1・8では、30人だと待ち行列があふれる。利用上限に合わせて決める

### 3. 確かめる（少額）

1. `npm run try:probe`（数円）：状態確認、事実が1件の選択肢（null も取れる列挙が1件の形）、ストリーミング。両方のサービスで1回ずつ（`AI_PROVIDER` を変えて）。使用量が届かなければ失敗（×）になる
2. （時間と予算に余裕があれば）`npm run try:narration`（10円前後）：固定の5場面を両方のモデルに書かせ、`scratch/narration-<日時>.md` をモデル名を伏せて読む。読み終えたら `.key.json` で答え合わせ
   - 観点：台詞が自然か、前のターンの出来事や選択が反映されているか、**確定した出来事と食い違っていないか**（1回でも食い違えば減点）
3. 選んだほうの `AI_PROVIDER` で本番ビルドし（`npm run build && npm run start`）、新しいタブで次を確かめる
   - 同意のダイアログの送り先と、`/api/system/health` の `aiProvider` が一致する
   - 架空の人物像で、初期設定から1ターン進め、描写と次の選択肢まで出る
   - この費用はリハーサル分として数える（予算の記録には入らない）
4. 課金したサービスで `try:setup`・`try:turn` を使うときは先に回数を決める。どちらも作り直し込みで予算を確保し、単価が分からない場合や残りが足りない場合は送らない。終了時に費用と予算の残りを確認する（使用量が不明な呼び出しがあれば予約額を計上する）
   - 初期設定と世界の出来事の確認は `npm run try:setup` を1回、`npm run try:turn -- premise 2` を最大2ターンに限る。`premise` は能力を使わない行動から、その前提に由来する世界の出来事（`world_change`）を確認するケース。429 が出たらそこで止め、やり直さない
   - 初期設定では推測の件数、短い能力名、最初の選択肢が4件で能力を使う行動がないことを見る。`premise` では採用された出来事が設定外の超常現象を含まないことと、次の選択肢4件・目標を確認する
5. 決め方：両方が問題なく動き、5組中4組以上 Gemini が好まれる → Gemini。差が小さい、または Gemini でだけ失敗や待ち時間が目立つ → Luna。迷ったら予算に余裕のある Luna。読み比べをしなかったら、事前確認が通ったほうの Gemini

### 4. 切り替えるとき（同意の取り直し）

- 同意の文言と版は `AI_PROVIDER` ごとに違う。切り替えると、前の送り先に同意した人にも、次に送る前に同意し直してもらう
- 画面は、AIに送る直前に毎回サーバーへ今の送り先を聞く（ビルドし直さなくても、開いたままのタブでも、新しい送り先の文言で同意を求める）。`.env` を変えたらサーバーを再起動する
- 展示中は切り替えない（切り替えると、遊んでいる途中の人にも同意のダイアログが出る）

## ホスト：公開する

> **`tunnel` は、[vps-setup.md](vps-setup.md) の確認をすべて終えてから使う。**
> 確認が済むまでは、`.env` が `TUNNEL_VPS_VERIFIED=no` のままなので起動しない。

`npm run build && npm run start` してから、別のターミナルで `npm run tunnel`。
`npm run tunnel` は開発サーバー（`npm run dev`）を公開しないこと。
公開している間は、この2つを動かしたままにする（PCがスリープすると止まる）。ビルドし直したら `start` も起動し直す（古いビルドのまま動き続ける）。

公開できたかは、`https://egghifuazu.me/api/system/health` が `"llm":"READY"` を返すかで確かめる。

VPSの外側（KAGOYAのセキュリティグループ）で、TCP **22・80・443** を許可しておく。80・443 が無いと Caddy が証明書を取れず、22 が無いとトンネルを張れない。編集するときに 22 を外さないこと（2026-12-19、80・443 を足したときに 22 が外れ、トンネルが切れた）。

`.env`（ホスト）：

```
TUNNEL_SSH_KEY=<VPSのrootの鍵>
TUNNEL_SSH_HOST=root@<VPSのIPアドレス>
```

`npm run llm:share` / `npm run llm:connect`（ホストのLM Studioを相方と共有する仕組み）は、Groqに切り替えたので **使わない**。スクリプトとVPSの設定は残してある。

## 展示当日にLM Studioへ切り替える

ネットワークを使わずに、ホストのPCだけでLLMを動かしたいときの手順。**本番の前に必ずリハーサルする**（Groqで調整したプロンプトが、小さいモデルでも動くかを確かめるため）。

### 1. LM Studioを起動する

```powershell
lms server start --port 1234                                   # 127.0.0.1だけで待ち受ける
lms load qwen_qwen3.5-9b --context-length 16384 --gpu max -y
```

- LM Studioの `Serve on Local Network` は **オフのまま**（外部に公開しない）
- モデルの思考モード（Thinking）は、LM Studioのモデル設定で **必ずオフ** にする（以前はコードでオフにしていたが、今はLM Studio側の設定だけが頼り）。あわせて、開発者設定の「推論の内容を `reasoning_content` に分ける」をオンにしておく
  - **モデルを替えたら、そのモデルでもオフにする**（設定はモデルごと。新しいPCやダウンロードしたばかりのモデルは、オンのことがある）。保存先は `~/.lmstudio/.internal/user-concrete-model-default-config/` のモデルごとのファイルで、`llm.prediction.reasoning.enableThinking` が `false` になっていればよい
  - LM Studio Hub の形式のモデル（モデルキーが `qwen/qwen3.8-27b` のように「作者/名前」のもの）は、上のキーでは切れない。チャット画面の右の欄「カスタムフィールド」の **Enable Thinking** をオフにして、モデルを読み込み直す（2026-12-14、qwen3.8-27b で確認）
  - オフになったかは、直接呼んで `usage.completion_tokens_details.reasoning_tokens` が 0 になることで確かめる
  - オンのままだと（2026-12-14の計測、qwen3.5-9b）：構造化出力の1回目が思考だけで出力上限を使い切って作り直しになり（1回30秒以上）、物語の描写は本文が空になる（空の描写は `AI_INVALID_OUTPUT` になり、保存されない）
  - アプリが取り除けるのは、構造化出力の `<think>…</think>` と、開始タグの無い `</think>` より前の部分だけ。**物語のストリーミングでは、開始タグの無い思考を取り除けない**（思考がそのまま画面に出る）
  - リハーサルでは、一度わざと思考をオンにして、どう壊れるかも見ておく

### 2. `.env` を切り替える

```
AI_PROVIDER=lmstudio
LM_STUDIO_BASE_URL=http://127.0.0.1:1234
LM_STUDIO_MODEL_ID=qwen_qwen3.5-9b
AI_STRUCTURED_MAX_TOKENS=4096
```

`AI_STRUCTURED_MAX_TOKENS` は **4096** にする（Groq用の2048のままだと、初期の世界（約1,700〜1,900トークン）が途中で切れることがある。LM Studioにはトークン/分の上限が無い）。Groqに戻すときは2048に戻す。

LM Studioでは `AI_STRUCTURED_STRICT` の既定が `false`（スキーマの記述を減らさず、LM Studioの文法制約で縛る。以前のSDKと同じ形）。Groq用に `AI_STRUCTURED_STRICT` を設定していたら、消しておく（`AI_REASONING_EFFORT` はLM Studioでは送らないので、そのままでよい）。

### 3. 確認する

1. `npm run dev`（本番は `npm run build && npm run start`）のあと、`/api/system/health` が `"aiProvider":"lmstudio"`・`"llm":"READY"`
2. `npm run try:simulation -- 3` で3回とも「採用」が出る
3. `npm run try:turn -- normal` と `npm run try:turn -- heavy` が最後まで進み、表示される描写の先頭に思考部分（`<think>` など）が混ざらないこと
4. 画面から1ゲームを通して遊び、物語に思考部分が混ざらないこと

戻すときは `AI_PROVIDER=groq`・`AI_STRUCTURED_MAX_TOKENS=2048` にしてサーバーを再起動する。

## 困ったとき

| 症状 | 確認すること |
|---|---|
| health が `INVALID_CONFIGURATION` | groq：`GROQ_API_KEY`・`GROQ_MODEL_ID` が `.env` にあるか。lmstudio：`LM_STUDIO_BASE_URL` が `http://127.0.0.1:<port>` か |
| health が `UNAUTHORIZED` | APIキーが正しいか、削除されていないか |
| health が `MODEL_NOT_FOUND` | groq：`GROQ_MODEL_ID` が `availableModels` にあるか。lmstudio：`lms ls` の名前と一致させる |
| health が `MODEL_NOT_LOADED` | （lmstudio）`lms ps` を見て、モデルをロードする |
| health が `UNREACHABLE` | groq：ネットにつながっているか。lmstudio：LM Studioのサーバーが起動しているか |
| health が `READY` なのに生成に失敗する | health は接続とモデルしか見ない。`npm run try:simulation` で実際に生成を試し、サーバーのログを見る |
| `AI_BUSY` が続く | Groqの無料枠の上限。1分ほど待つ。2人で同じ組織を使っていないか |
| `AI_UNAVAILABLE` でログに `HTTP 400` | Groqがスキーマを受け付けていない。`AI_STRUCTURED_STRICT=false` で回避し、ログの説明を共有する |
| `tunnel` が「VPSの安全確認が済んでいない」で止まる | 正常な動作。[vps-setup.md](vps-setup.md) を終えてから `.env` を `TUNNEL_VPS_VERIFIED=yes` にする |
| SSHが不意に切れたあと、`tunnel` が `remote port forwarding failed` で終了する | VPSに古い接続が残って3001番をふさいでいる。VPSで `ss -tlnp \| grep ':3001'` を見て、表示された `sshd` の pid を `kill` してから `npm run tunnel` |
| `https://egghifuazu.me` がつながらない・証明書のエラー | セキュリティグループで 80・443 が許可されているか。VPSの `journalctl -u caddy` で証明書の取得に失敗していたら、許可したあと `systemctl restart caddy` ですぐ取り直させる |
| `npm run start` が `EADDRINUSE`（3000番が使用中） | 前に起動した `next start` か `next dev` が残っている。止めてから起動する（`dev` を公開しないこと） |
| `npm run db:up` が失敗 | Docker Desktopが起動しているか |
| `npm test` で openapi.json のテストが落ちる | `npm run openapi` を実行してコミットする |
| `npm test` が「TEST_DATABASE_URL が必要です」で落ちる | `.env` に `TEST_DATABASE_URL` を書き、`npm run db:test:prepare` を実行する（[テスト用のDB](#テスト用のdb)） |
