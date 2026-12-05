# 分担とTask

12/20（発表）までに、2人がそれぞれ何をするかの一覧。Taskを始めたら「状態」を更新する。

| 担当 | 範囲 | Task |
|---|---|---|
| **ホスト**（画面・AI） | `src/lib/engine/`・`src/server/ai/`・`src/server/simulation/`・画面 | `H-1` 〜 `H-13` |
| **相方**（バックエンド） | `src/app/api/**/route.ts`・`prisma/`・APIの処理（`src/server/` のうちAI以外） | `B-1` 〜 `B-7` |
| 2人 | 結合と展示の準備 | `J-1` 〜 `J-2` |

**どちらも [AGENTS.md](../AGENTS.md) と契約（`src/contracts/`）を厳守する。** 契約を変えたくなったら、変えずに相手に相談する（変えるPRは必ず相手がレビューする。[workflow.md](workflow.md)）。

---

## 全体の流れ

```
ホスト：H-1〜H-6（エンジン→AI→runTurn）──────────────┐
                                                     ├─→ B-7 advanceWorldNode ─→ J-1 結合 ─→ J-2 展示の準備
相方：B-1 DB → B-2〜B-6（人物像・世界線のAPI。mockで作る）┘
ホスト：H-9 画面の設計 → H-10〜H-13 画面（固定データで作り、APIができたら差し替える）
ホスト：H-8 AIの残り3つ（B-4・B-5 の実機の動きに必要）
```

- **相方を待たせるのは `H-6`（`runTurn`）だけ。** ホストは `H-1`〜`H-6` を先に進める
- 相方は `AI_PROVIDER=mock` で、`B-1`〜`B-6` をすぐ始められる
- 画面は、APIが `planned` の間は固定データで作る。APIが `available` になったら `callApi` / `streamApi` に差し替える

---

## ホスト（画面・AI）

### エンジンとAI（実装計画の Task 2〜8）

詳しい手順は [実装計画](superpowers/plans/2026-12-03-action-driven-turn.md)、理由は [設計書](superpowers/specs/2026-12-03-action-driven-turn-design.md) にある。ここでは順番と中身だけ書く。

| Task | 計画 | 作るもの | 状態 |
|---|---|---|---|
| `H-1` | Task 2 | 数値の丸めと上限・効果の適用（`applyEffects`・`appendEvent`）・新しい効果の検証 | 未着手 |
| `H-2` | Task 3 | 身近な人から登場人物を作る・信頼と親しさの初期値（`relations.ts`） | 未着手 |
| `H-3` | Task 4 | 行動の形の検証・成功確率・抽選・行動の結果（`action.ts`） | 未着手 |
| `H-4` | Task 5 | 時間の経過・世界の出来事を起こすか／いつ／タネ（`time.ts`・`world-events.ts`） | 未着手 |
| `H-5` | Task 6 | AIに渡すスキーマ・`WorldLineAi` の変更・`llm.ts` の `narrateTurn` と `proposeChoices`・プロンプト・mock | 未着手 |
| `H-6` | Task 7 | **1ターンの組み立て `runTurn`**（`B-7` が使う）・`action_resolved` を含むストリームのテスト | 未着手 |
| `H-7` | Task 8 | 実機での確認スクリプト（`try-turn.mts`）と文書 | 未着手 |

### AIの残り（実装計画の範囲外）

| Task | 作るもの | 状態 |
|---|---|---|
| `H-8` | `llm.ts` の未実装3つ：`inferPersonaFacts`（人物像の推測）・`proposeWorldSetup`（世界のルールと質問の提案）・`createInitialWorld`（初期の世界）。先に設計書と実装計画を作る | 未着手 |

### 画面

画面の設計書はまだない。`H-9` で作ってから `H-10` 以降を進める。

| Task | 作るもの | 状態 |
|---|---|---|
| `H-9` | 画面の設計書（画面の流れ・各画面で呼ぶAPI・エラーの見せ方） | 未着手 |
| `H-10` | 最初の同意・プロフィール入力（[product.md](product.md) の同意文と、実名を書かないよう促す注意文） | 未着手 |
| `H-11` | 「AIが理解したあなた」の確認・修正・身近な人の登録（「あだ名や『友人A』などで登録してください」の案内） | 未着手 |
| `H-12` | 世界線の作成（ルールの提案と確定・世界線ごとの質問）と、世界線の一覧 | 未着手 |
| `H-13` | ターン画面（物語のストリーミング・選択肢・自由入力・`done` まで未確定として表示・`REQUEST_IN_PROGRESS` と `CONFLICT` の扱い）と分岐（古いターンから進め直す） | 未着手 |

画面の決まり：APIは `callApi` / `streamApi` だけで呼ぶ。型は契約から取る。エラーは `ApiClientError` の `code` で分ける（[AGENTS.md](../AGENTS.md) §3）。

---

## 相方（バックエンド）

APIの書き方は [AGENTS.md](../AGENTS.md) §2 と [api.md](api.md)。実装したら、同じPRで契約の `availability` を `"available"` にする。実装状況は `npm run contract:status` で見る。

| Task | 作るもの | 待つもの | 状態 |
|---|---|---|---|
| `B-1` | DBの更新：人物像の身近な人（`people`）・ターンの `requestId`（「世界線・親ターン・`requestId`」の組で一意）・選択肢を行動の形（`intent`）つきで保存。`npm run db:migrate` | なし | 未着手 |
| `B-2` | 人物像：`createPersona`・`getCurrentPersona`・`updatePersona`（`CONFLICT` を含む） | `B-1` | 未着手 |
| `B-3` | 人物像の項目：`createPersonaFact`・`updatePersonaFact` | `B-1` | 未着手 |
| `B-4` | 人物像の推測：`inferPersonaFacts`（否定された項目をAIに使わせない） | `B-1`。mockで作れる（実機は `H-8`） | 未着手 |
| `B-5` | 世界線の作成：`createWorldSetup`・`createWorld` | `B-1`。mockで作れる（実機は `H-8`） | 未着手 |
| `B-6` | 世界線の参照：`listWorlds`・`getWorld`・`getWorldNode`（内部の `WorldState` を `PublicWorldState` に変換し、選択肢から `intent` を外して返す） | `B-1` | 未着手 |
| `B-7` | ターン：`advanceWorldNode`（ストリーミング。設計書 [11章](superpowers/specs/2026-12-03-action-driven-turn-design.md#11-apiを実装するときの要件今回は範囲外) の要件すべて） | `H-6`（`runTurn`） | 未着手 |

`B-7` で必ず守ること（設計書11章）：

- 開始前に、持ち主・世界線と親ターン・選択肢・`requestId` の重複を確かめる
- `runTurn` を最後まで読み、**保存してから** `done` を送る
- 同じ `requestId`：保存済みなら `done` だけ、処理中なら `REQUEST_IN_PROGRESS`、内容が違えば `CONFLICT`
- 未公開の材料（伏線・`knownFactIds`・登場人物の目的と記憶など）を、どこにも出さない

---

## 2人で

| Task | 内容 | 待つもの | 状態 |
|---|---|---|---|
| `J-1` | 結合：画面からプロフィール入力→世界線の作成→ターン→分岐まで、`AI_PROVIDER=groq` で通す | `H-13`・`B-7` | 未着手 |
| `J-2` | 展示の準備：`AI_PROVIDER=lmstudio` でのリハーサル（[setup.md](setup.md)）・公開の確認 | `J-1` | 未着手 |

各Taskの完了の条件は [workflow.md](workflow.md)（`npm run typecheck`・`npm run lint`・`npm test` がすべて通る。画面はブラウザで確かめる）。
