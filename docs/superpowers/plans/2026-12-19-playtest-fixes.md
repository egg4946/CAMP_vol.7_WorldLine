# 試遊で見つかった問題の修正 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 2026-12-19 の試遊で見つかった問題のうち、2〜7・9〜12 を直す（1は e6c124e で済み、8は対象外）。

**Architecture:** 確率はエンジン（`src/lib/engine`）、AIへの指示と入力はプロンプト（`src/server/simulation/prompts.ts`）と `runTurn`、見た目は画面の部品と `src/lib/pixel`・`src/lib/turn` で直す。契約（`src/contracts/`）は変えない。

**Tech Stack:** Next.js 16 / TypeScript / Vitest

**Spec:** `docs/superpowers/specs/2026-12-19-playtest-fixes-design.md`（「承認時の条件」が表より優先）

## Global Constraints
- 何が起きたか（成否・出来事の有無）はプログラムが決める。2はプロンプトで描き方を変えるだけ
- 契約（`src/contracts/`）を変えない。新しい入力はAIへの内部の入力（`src/server/ai/port.ts` の型）だけ
- 行動の成功率の上限は 0.95、下限は 0.05（既存の `MAX_CHANCE`・`MIN_CHANCE`）
- 失敗の連続の補正：1回につき +0.15、最大3回分。分岐元の状態の履歴だけを数え、世界の出来事（`outcome === null`）は飛ばす。成功・一部成功で途切れる
- 世界の出来事の基本の起きやすさ：1/2
- 曜日はゲーム内の日付から計算する。祝日は判定しない
- 確率・表記の値を確かめている既存のテストは、新しい値に合わせて直す（意図した変更として、PRに書く）
- コメント・UIの文言は日本語。`AI_PROVIDER=mock` で動くまま

## Review Focus
- 自由入力がルールに反した行動（feasible=false）で、能力を使う行動でも「思わぬ形で働いた」と描かれない → Task 3 のテスト（`ruleViolation: true` が描写と世界の出来事の入力に届く）
- 失敗の連続の数え方が、ほかの枝や世界の出来事を数えない → Task 1 のテスト（出来事を挟んだ失敗・一部成功で途切れる）
- 補正で成功率が 0.95 を超えない → Task 1 のテスト
- 本文に場所の言葉が無い・最後の段落に無いときも、今までどおり背景が選ばれる → Task 7 のテスト（全体から探す）
- 最初のターン（choiceTaken が null）の木の見出しは「はじまり」のまま → Task 8 のテスト

---

### Task 1: 失敗の連続で成功率を上げる（3）

**Files:**
- Modify: `src/lib/engine/action.ts`
- Test: `src/lib/engine/action.test.ts`

**Interfaces:**
- Produces: `export function failureStreak(state: WorldState): number`（0〜3）。`successChance` の中で使う

- [ ] **Step 1: テストを書く**（`describe("failureStreak")` と `successChance` に追加）
  - 履歴の末尾の行動の記録（`outcome !== null`）が failure, failure → 2。間に世界の出来事（`outcome: null`）を挟んでも 2
  - 末尾から failure, partial, failure → 1（一部成功で途切れる）。success でも同じ
  - failure が5件続いても 3
  - `successChance`：連続2回のとき、補正なしより 0.3 高い（気力50・ふつう・相手なしで 0.5 → 0.8）。気力100・慎重・連続3回でも 0.95 以下
- [ ] **Step 2: 失敗することを確かめる** `npx vitest run src/lib/engine/action.test.ts`
- [ ] **Step 3: 実装** `failureStreak` は `state.eventHistory` を後ろから見て、`outcome === null` は飛ばし、`failure` を数え、それ以外で止める（最大3）。`successChance` で `chance += 0.15 * failureStreak(state)` を上限・下限の丸めの前に足す。rest は今までどおり1
- [ ] **Step 4: 通ることを確かめる**（同じコマンド）
- [ ] **Step 5: コミット**

### Task 2: 世界の出来事の基本率を 1/2 に（11）

**Files:**
- Modify: `src/lib/engine/world-events.ts`（`BASE_CHANCE`）
- Test: `src/lib/engine/world-events.test.ts`

- [ ] **Step 1: テストを書く** 伏線なし・期間0日・ふつうの talk・一部成功の起きやすさ（既存の `rate` ヘルパー）が 0.45〜0.55。コメントの「基本 1/3」を 1/2 に直す
- [ ] **Step 2: 失敗することを確かめる** `npx vitest run src/lib/engine/world-events.test.ts`
- [ ] **Step 3: 実装** `BASE_CHANCE = 1 / 2`。関数のドキュメントの「基本は約1/3」も直す
- [ ] **Step 4: 通ることを確かめる**。ほかに落ちるテスト（turn・try-turn など）があれば、値の前提を新しい率に直し、直したものを記録する
- [ ] **Step 5: コミット**

### Task 3: 能力の失敗は「思わぬ形で働く」。ルール違反は除く（2）

**Files:**
- Modify: `src/server/ai/port.ts`、`src/server/simulation/turn.ts`、`src/server/simulation/prompts.ts`
- Test: `src/server/simulation/prompts.test.ts`、`src/server/simulation/turn.test.ts`

**Interfaces:**
- Produces: `NarrateTurnInput.action` に `ruleViolation?: boolean`、`ProposeEventsInput.action` に `ruleViolation?: boolean`（省略は false）。`runTurn` は `feasible === false` のとき両方に true を渡す

- [ ] **Step 1: テストを書く**
  - prompts：描写の入力の `action.ruleViolation` が渡した値（省略で false）。世界の出来事の `thisTurnAction.ruleViolation` も同じ
  - prompts：描写の指示に「use_ability」「ruleViolation」「思わぬ形」を含む。世界の出来事の指示に「ruleViolation」を含む
  - turn：mock の `interpretAction` を `feasible: false` を返すように差し替え、`worldEvent: "always"` で進めると、`narrateInputs[0].action.ruleViolation` と `eventInputs[0].action.ruleViolation` が true。選択肢から選んだら両方 false
- [ ] **Step 2: 失敗することを確かめる**
- [ ] **Step 3: 実装**
  - 描写の指示に足す：「action.kind が use_ability で action.ruleViolation が false なら、失敗・一部成功でも能力が発動しなかった・使えなかった・送れなかったことにしない。能力は働くが、思いどおりの形にならない（思わぬ形・代償・副作用で働く）として描く。目的は果たせない（成功にしない）。ruleViolation が true の行動は世界のルール上できないので、能力も発動せず、実行できなかったものとして描く」
  - 世界の出来事の指示に足す：「thisTurnAction.kind が use_ability で ruleViolation が false なら、失敗・一部成功でも能力は思わぬ形で働いた前提で反応を書く。ruleViolation が true なら能力は発動していない」
- [ ] **Step 4: 通ることを確かめる**
- [ ] **Step 5: コミット**

### Task 4: 能力を使う選択肢を具体的に（4。初回とターン後の両方）

**Files:**
- Modify: `src/server/simulation/prompts.ts`（`CHOICES_SYSTEM`・`INITIAL_WORLD_SYSTEM`）
- Test: `src/server/simulation/prompts.test.ts`

- [ ] **Step 1: テストを書く** `buildChoicesPrompt` と `buildInitialWorldPrompt` の system に、同じ1行の指示（定数 `ABILITY_CHOICE_RULE`）を含む。指示は「use_ability の選択肢は、何に・どう使うかを label に具体的に書く。能力が言葉・文・投稿などで働くなら、その文面を「」で入れる」
- [ ] **Step 2〜5:** 失敗を確認 → 定数を両方の system に入れる → 通ることを確認 → コミット

### Task 5: 曜日を渡す（10）

**Files:**
- Modify: `src/lib/pixel/game-date.ts`（`describeGameTime`）、`src/server/simulation/prompts.ts`（描写の指示・`buildInitialWorldPrompt`）
- Test: `src/lib/pixel/game-date.test.ts`、`src/server/simulation/prompts.test.ts`

- [ ] **Step 1: テストを書く**
  - `describeGameTime("2026-12-19T09:00:00+09:00")` が `"12月19日（土）の朝"`。既存の表の期待値にも曜日を足す（意図した変更）
  - `buildInitialWorldPrompt` の入力に `startDay: "12月19日（土）の朝"`
  - 描写と初期の世界の指示に「曜日」を含む（「土日に授業や仕事がある前提にしない」）
- [ ] **Step 2:** 失敗を確認
- [ ] **Step 3: 実装** 曜日は `formatGameDate` と同じ計算（`Date.UTC` の `getUTCDay`）。描写と初期の世界の指示に「日付の曜日に合わせる。土日に授業・通常の仕事がある前提にしない（祝日は考えない）」
- [ ] **Step 4〜5:** 通ることを確認（prompts の既存の `time` の期待値も曜日つきに直す）→ コミット

### Task 6: 人物は役目のまま（12）

**Files:**
- Modify: `src/server/simulation/prompts.ts`
- Test: `src/server/simulation/prompts.test.ts`

- [ ] **Step 1: テストを書く** 描写と世界の出来事の system に「role の立場・仕事のまま」を含む
- [ ] **Step 2〜5:** 失敗を確認 → 両方に「人物は role の立場・仕事のまま話し、動く（ほかの職場・役目の用事を持ち出さない）」→ 通ることを確認 → コミット

### Task 7: 背景はターンの終わりの場所、人物は名前の出た人だけ（5）

**Files:**
- Modify: `src/lib/pixel/scene.ts`（`KEYWORDS`・`pickBackground`・`pickCast`）
- Test: `src/lib/pixel/scene.test.ts`

- [ ] **Step 1: テストを書く**
  - 本文が「講義室で…\n\nラウンジのカウンターで…」なら campus（最後の段落を先に探す）。最後の段落に場所の言葉が無ければ全体から探す（今までどおり）
  - 「学生ラウンジ」「図書館」「キャンパス」「研究室」「学食」→ campus。「講義」→ classroom
  - `pickCast(people, "ひとりで考えた")` は空（既存の「信頼の高い順に2人」のテストを直す。意図した変更）
- [ ] **Step 2:** 失敗を確認
- [ ] **Step 3: 実装** `pickBackground` は最新の出来事のタイトル・要約と本文の最後の段落で先に探し、無ければ今までの全体の文で探す。`pickCast` は名前の出た人だけ（最大3人）
- [ ] **Step 4〜5:** 通ることを確認 → コミット

### Task 8: 木の見出しは自分の行動（6）

**Files:**
- Modify: `src/lib/turn/tree.ts`（`labelOf`）
- Test: `src/lib/turn/tree.test.ts`

- [ ] **Step 1: テストを直す** 「説明は選んだ行動の文言・自分で書いた文、無ければ eventTitle、どちらも無ければ「はじまり」」。eventTitle と choiceTaken の両方があるノードでは choiceTaken
- [ ] **Step 2〜5:** 失敗を確認 → `labelOf` の順を入れ替え → 通ることを確認 → コミット

### Task 9: 木の図を大きく、ターン番号と分かれ目の印（7）

**Files:**
- Modify: `src/lib/turn/tree.ts`（分かれ目の判定）、`src/components/turn/branch-tree.tsx`
- Test: `src/lib/turn/tree.test.ts`

**Interfaces:**
- Produces: `TreePoint` に `fork: boolean`（子が2つ以上）

- [ ] **Step 1: テストを書く** 子が2つあるノードだけ `fork: true`
- [ ] **Step 2:** 失敗を確認
- [ ] **Step 3: 実装** `buildTreeLayout` で子の数を数える。部品は `CELL_X` 48・`CELL_Y` 34・`DOT` 10、点の下にターン番号（`font-dot` の小さい文字）、`fork` の点は外枠の四角（accent）で囲む
- [ ] **Step 4〜5:** 通ることを確認 → コミット（見た目は Task 11 でブラウザで確認）

### Task 10: 自由入力の例文（9）

**Files:**
- Modify: `src/components/turn/choice-list.tsx`

- [ ] **Step 1:** placeholder を「例：思い切って隣の席の人に話しかける」にする（テストなし。文言だけ）→ コミット

### Task 11: 全体の確認

- [ ] `npm run typecheck`・`npm run lint`・`npm test` がすべて通る
- [ ] 実機のLLMで：能力の失敗（ruleViolation false / true）の描写、能力を使う選択肢（初回とターン後）、曜日つきの描写を1回ずつ見る
- [ ] ローカルの開発サーバー（AI_PROVIDER=mock）で、背景と人物・木の見出しと図・例文を見る
