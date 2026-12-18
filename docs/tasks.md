# 分担とTask

12/20（発表）までに、2人がそれぞれ何をするかの一覧。Taskを始めたら「状態」を更新する。

| 担当 | 範囲 | Task |
|---|---|---|
| **ホスト**（画面・AI） | `src/lib/engine/`・`src/server/ai/`・`src/server/simulation/`・画面 | `H-1` 〜 `H-14` |
| **相方**（バックエンド） | `src/app/api/**/route.ts`・`prisma/`・APIの処理（`src/server/` のうちAI以外） | `B-1` 〜 `B-7` |
| 2人 | 結合と展示の準備 | `J-1` 〜 `J-3` |

**どちらも [AGENTS.md](../AGENTS.md) と契約（`src/contracts/`）を厳守する。** 契約を変えたくなったら、変えずに相手に相談する（変えるPRは必ず相手がレビューする。[workflow.md](workflow.md)）。

---

## 全体の流れ

```
【前半】mockで最初のターンまでつなぐ
  ホスト：H-1 → H-2（buildInitialState を渡す）
  ホスト：H-9 画面の設計 → H-10〜H-12
  相方  ：B-1 → B-2〜B-4・B-6・B-5（createWorld の仕上げは H-2 のあと）・B-7 の先に作れる部分
          └→ J-1 mockで「プロフィール入力 → 世界線の作成 → 最初のターンの表示」

【後半】ターンを動かし、Groqで最後まで通す
  ホスト：H-3〜H-6（runTurn を渡す）→ H-7
  ホスト：H-8 AIの残り3つ、H-13 ターン画面と分岐
  相方  ：B-7 の仕上げ（runTurn をつなぐ）
          └→ J-2 Groqで全体を結合 → J-3 展示の準備
```

相方を待たせるところは2か所ある。ホストは、この2つを先に渡す。

| 相方のTask | 待つもの | 待たずに進められる部分 |
|---|---|---|
| `B-5` の `createWorld` | `H-2` の `buildInitialState`（AIの出力に、登録した人と数値の初期値を組み込んで `WorldState` にする） | `createWorldSetup` すべて・`createWorld` の入力の確認と保存の形 |
| `B-7` の `advanceWorldNode` | `H-6` の `runTurn`（接続部分だけ） | 持ち主の確認・`requestId` の重複判定・保存・`done` だけのストリーム（偽物の `runTurn` でテストする） |

- `H-2` は実装計画の Task 3 なので、`H-1`（Task 2）のすぐあとに渡せる
- **固定データの画面を全部作ってから結合しない。** `H-2` と `B-2`・`B-5`・`B-6` ができたら、mock で「プロフィール入力 → 世界線の作成 → 最初のターンの表示」までをつなぐ（`J-1`）。受け渡しのズレ（`PublicWorldState` への変換・選択肢から `intent` を外す、など）を早く見つけるため
- 画面は、APIが `planned` の間は固定データで作り、`available` になったら順に `callApi` / `streamApi` に差し替える
- Groqで最初から最後まで通すには、`H-8`（AIの残り3つ）も要る（2026-12-05 に実装。`npm run try:setup` で確認できる）

---

## ホスト（画面・AI）

### エンジンとAI（実装計画の Task 2〜8）

詳しい手順は [実装計画](superpowers/plans/2026-12-03-action-driven-turn.md)、理由は [設計書](superpowers/specs/2026-12-03-action-driven-turn-design.md) にある。ここでは順番と中身だけ書く。

| Task | 計画 | 作るもの | 状態 |
|---|---|---|---|
| `H-1` | Task 2 | 数値の丸めと上限・効果の適用（`applyEffects`・`appendEvent`）・新しい効果の検証 | 完了 |
| `H-2` | Task 3 | 身近な人から登場人物を作る・信頼と親しさの初期値・**`buildInitialState`**（`relations.ts`。`B-5` が使うので早めに渡す） | 完了 |
| `H-3` | Task 4 | 行動の形の検証・成功確率・抽選・行動の結果（`action.ts`） | 完了 |
| `H-4` | Task 5 | 時間の経過・世界の出来事を起こすか／いつ／タネ（`time.ts`・`world-events.ts`） | 完了 |
| `H-5` | Task 6 | AIに渡すスキーマ・`WorldLineAi` の変更・`llm.ts` の `narrateTurn` と `proposeChoices`・プロンプト・mock | 完了 |
| `H-6` | Task 7 | **1ターンの組み立て `runTurn`**（`B-7` が使う）・`action_resolved` を含むストリームのテスト | 完了 |
| `H-7` | Task 8 | 実機での確認スクリプト（`try-turn.mts`）と文書 | 完了 |

### AIの残り（実装計画の範囲外）

| Task | 作るもの | 状態 |
|---|---|---|
| `H-8` | `llm.ts` の未実装3つ：`inferPersonaFacts`（人物像の推測）・`proposeWorldSetup`（世界のルールと質問の提案）・`createInitialWorld`（初期の世界）。先に設計書と実装計画を作る。`J-2`（Groqでの結合）に必須 | 完了 |

### 画面

画面の設計書は [2026-12-06-screens-design.md](superpowers/specs/2026-12-06-screens-design.md)、実装計画は [2026-12-06-screens.md](superpowers/plans/2026-12-06-screens.md)。`H-10`〜`H-13` は固定データ（契約で `planned` のAPIの代わり）で動く。相方のAPIが `available` になれば、画面のコードを変えずに本物につながる（`J-1`・`J-2`）。

| Task | 作るもの | 状態 |
|---|---|---|
| `H-9` | 画面の設計書（画面の流れ・各画面で呼ぶAPI・エラーの見せ方） | 完了 |
| `H-10` | 最初の同意・プロフィール入力（[product.md](product.md) の同意文と、実名を書かないよう促す注意文） | 固定データで完了（本物のAPIとの結合は J-1・J-2） |
| `H-11` | 「AIが理解したあなた」の確認・修正・身近な人の登録（「あだ名や『友人A』などで登録してください」の案内） | 固定データで完了（本物のAPIとの結合は J-1・J-2） |
| `H-12` | 世界線の作成（ルールの提案と確定・世界線ごとの質問）と、世界線の一覧 | 固定データで完了（本物のAPIとの結合は J-1・J-2） |
| `H-13` | ターン画面（物語のストリーミング・選択肢・自由入力・`done` まで未確定として表示・`REQUEST_IN_PROGRESS` と `CONFLICT` の扱い）と分岐（古いターンから進め直す） | 固定データで完了（本物のAPIとの結合は J-1・J-2） |
| `H-14` | はじめての人の案内（タイトルの「このゲームについて」・進み具合・案内役のひとこと・ターン画面のツアーと「遊び方」）と迷いやすい所の修正（[設計書](superpowers/specs/2026-12-09-onboarding-tutorial-design.md)） | 完了 |

画面の決まり：APIは `callApi` / `streamApi` だけで呼ぶ。型は契約から取る。エラーは `ApiClientError` の `code` で分ける（[AGENTS.md](../AGENTS.md) §3）。

画面の確かめ方（開発時だけ）：URLに `?fake-error=AI_BUSY&fake-error-endpoint=advanceWorldNode`（`&fake-error-count=N` で N 回）を付けると、そのAPIだけをわざと失敗させられる。`?fake-api=all` で `available` のAPIも固定データにし、`?fake-api=off` で戻す。

---

## 相方（バックエンド）

APIの書き方は [AGENTS.md](../AGENTS.md) §2 と [api.md](api.md)。実装したら、同じPRで契約の `availability` を `"available"` にする。実装状況は `npm run contract:status` で見る。

| Task | 作るもの | 待つもの | 状態 |
|---|---|---|---|
| `B-1` | DBの更新：人物像の身近な人（`people`）・ターンの `requestId`（「世界線・親ターン・`requestId`」の組で一意）・**再送の判定に使う、元のリクエストの `action` と `timeSkip`**（契約の `AdvanceRequest`：保存済みで内容が同じなら `done` だけ、違えば `CONFLICT`。`timeSkip` の省略は `"day"` と同じとみなす）・選択肢を行動の形（`intent`）つきで保存。処理中の判定用に `turn_request_locks` を追加（同じ組の再送が同時に来たら2回目は一意制約違反→`REQUEST_IN_PROGRESS`）。`npm run db:migrate` | なし | 完了 |
| `B-2` | 人物像：`createPersona`・`getCurrentPersona`・`updatePersona`（`CONFLICT` を含む）。Cookie `wl_player` の読み書き（`src/server/player.ts`）も作る | `B-1` | 完了 |
| `B-3` | 人物像の項目：`createPersonaFact`・`updatePersonaFact` | `B-1` | 完了 |
| `B-4` | 人物像の推測：`inferPersonaFacts`（否定された項目をAIに使わせない） | `B-1`。mockで作れる（実機は `H-8`） | 完了 |
| `B-5` | 世界線の作成：`createWorldSetup`・`createWorld`（AIの出力を `buildInitialWorld` に通し、返った状態と選択肢で最初のターンを保存する。AIの人物のIDが身近な人と重なったときの付け替えも済む） | `B-1`。`createWorldSetup` は mock ですぐ作れる。`createWorld` の仕上げは `H-2`（実機は `H-8`） | 完了 |
| `B-6` | 世界線の参照：`listWorlds`・`getWorld`・`getWorldNode`（内部の `WorldState` を `PublicWorldState` に変換し、選択肢から `intent` を外して返す） | `B-1` | 完了 |
| `B-7` | ターン：`advanceWorldNode`（ストリーミング。設計書 [11章](superpowers/specs/2026-12-03-action-driven-turn-design.md#11-apiを実装するときの要件今回は範囲外) の要件すべて） | `B-1`。持ち主の確認・再送の判定・保存は先に作れる（偽物の `runTurn` でテスト）。`runTurn` の接続だけ `H-6` | 完了 |

`B-7` で必ず守ること（設計書11章）：

- 開始前に、持ち主・世界線と親ターン・選択肢・`requestId` の重複を確かめる
- `runTurn` を最後まで読み、**保存してから** `done` を送る
- 同じ `requestId`：保存済みなら `done` だけ、処理中なら `REQUEST_IN_PROGRESS`、内容が違えば `CONFLICT`
- 未公開の材料（伏線・`knownFactIds`・登場人物の目的と記憶など）を、どこにも出さない

---

## 2人で

| Task | 内容 | 待つもの | 状態 |
|---|---|---|---|
| `J-1` | 最初の結合：`AI_PROVIDER=mock` で、画面から「プロフィール入力 → 世界線の作成 → 最初のターンの表示」までを通す | `H-2`・`H-10`〜`H-12`・`B-2`・`B-5`・`B-6` | 完了（2026-12-11。項目の確認・修正・書き足し・再推測、人物像の変更、世界線の一覧、別のプレイヤーからは `NOT_FOUND`、公開用の状態に内部の材料が無いこと、スマホの幅も確認。ズレは登場人物の説明が2行重なる1件だけで、画面側で直した） |
| `J-2` | 全体の結合：画面からプロフィール入力→世界線の作成→ターン→分岐まで、`AI_PROVIDER=groq` で通す | `J-1`・`H-8`・`H-13`・`B-7` | 通った・課題1件（2026-12-14。人物像の推測・否定・世界線の作成・選択肢と自由入力のターン・過去のターンからの分岐・一覧の「続きから」まで、Groqで通した。否定した項目は物語と主人公に出ず、公開用の状態に内部の材料も無い。**課題：世界の出来事が起きるターンは、1分あけても無料枠の8,000トークン/分を超えて `AI_BUSY` になる**（[setup.md](setup.md) の計測）。ほか、決断が無いターンに「見送った」と書かれる描写を直した） |
| `J-3` | 展示の準備：`AI_PROVIDER=lmstudio` でのリハーサル（[setup.md](setup.md)）・公開の確認 | `J-2` | 公開は完了・残りあり（2026-12-19。展示は `AI_PROVIDER=openai`（GPT-6 Luna）に決めた。[vps-setup.md](vps-setup.md) の確認として、VPSの `GatewayPorts` を `no` にし、トンネルがVPSの127.0.0.1:3001だけで待ち受け、外から3001に直接つながらないことを確かめて `TUNNEL_VPS_VERIFIED=yes` にした。KAGOYAのセキュリティグループで TCP 22・80・443 を許可し、Caddy が証明書を取った。`npm run build && npm run start` と `npm run tunnel` で https://egghifuazu.me を公開し、PCのブラウザから、もしもを選ぶ → 同意 → プロフィール → AIの推測 → 世界のルール → ターン0 → 選択肢でターン1（判定・描写のストリーミング）まで通した。**残り：** LM Studio でのリハーサル（当日の予備）、スマホの実機での確認、同時に遊んだときの確認。ufw は未設定。SSHが不意に切れると、VPSに古い接続が残って3001番をふさぎ、`tunnel` が終了する（その接続の sshd を止めてから張り直す）） |

各Taskの完了の条件は [workflow.md](workflow.md)（`npm run typecheck`・`npm run lint`・`npm test` がすべて通る。画面はブラウザで確かめる）。
