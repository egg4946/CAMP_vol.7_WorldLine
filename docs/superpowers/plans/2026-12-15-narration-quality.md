# 描写の質をプログラムの入力整理で上げる 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 9Bの描写の崩れ（数値の名前・経過時間の換算・初発見の繰り返し・人称と文体・能力名の言い換え）を、AIの呼び出しを増やさずに減らす。

**Architecture:** 経過時間の表示文は engine の純粋な関数 `describeElapsed` で作る。`buildNarrationPrompt` が数値の変化（方向だけ・0を除く）、経過時間の表示文、`before` の直近の出来事を渡す。指示の不足はシステムプロンプトに足す。

**Tech Stack:** TypeScript / Vitest

**Spec:** `docs/superpowers/specs/2026-12-15-narration-quality-design.md`

## Global Constraints

- AIの呼び出し回数・契約・`WorldLineAi` / `NarrateTurnInput` の形・保存する状態は変えない
- 描写のプロンプトに `elapsedDays`・`from`・`to` を渡さない
- システム部分は状態によらず同じ（既存テスト「システム部分は状態によらず同じ」）
- 未公開の材料を描写に渡さない（既存テスト）

## Review Focus

- 決断で時間が途中で止まったターン（例 2.25日）：選んだ期間ではなく「2日と6時間」になる → Task 1・2 のテスト
- 数値がすべて0のターン：数値の変化が空になる → Task 2 のテスト
- 1ターン目（履歴が空）：recentEvents が空配列で壊れない → Task 2 のテスト
- 今回の行動・出来事が after にだけある：recentEvents に入らない → Task 2 のテスト

---

### Task 1: `describeElapsed`

**Files:** Modify `src/lib/engine/time.ts`、Test `src/lib/engine/time.test.ts`

**Interfaces:** Produces `describeElapsed(days: number): string`

- [ ] テスト：0 →「時間はほとんど進んでいない」、-1 → 同じ、0.25 →「6時間」、1 →「1日」、2.25 →「2日と6時間」、7 →「1週間」、9 →「1週間と2日」、30 →「1か月」、365 →「1年」、400 →「約1年と1か月」
- [ ] 失敗を確かめる → 実装（時間数に丸め、年365・か月30・週間7・日・時間の順に分け、0でない上位2つを「と」でつなぎ、残りがあれば「約」）→ 通す → コミット

### Task 2: 描写の入力（`buildNarrationPrompt`）

**Files:** Modify `src/server/simulation/prompts.ts`、Test `src/server/simulation/prompts.test.ts`

**Interfaces:** Consumes `describeElapsed`、`STAT_LABELS`（`@/lib/copy`）

- [ ] 既存テスト「成否と経過日数を含む」を仕様変更として書き直す：`elapsed` が「1週間」、JSONに `elapsedDays`・`from`・`to` のキーが無い
- [ ] テスト：elapsedDays 2.25 → `elapsed` が「2日と6時間」
- [ ] テスト：気力 50→60・ほかは0 → `statChanges` が `[{ name: "気力", direction: "上がった" }]` だけ。数値（60・10）を含まない。信頼が下がった人物だけ `trustChanges` に「下がった」で入り、0の人物は入らない
- [ ] テスト：すべて0 → `statChanges`・`trustChanges` が空配列
- [ ] テスト：`recentEvents` は `before.eventHistory` の直近3件のタイトルと要約だけ（キーは title・summary のみ）。after にだけある出来事（今回の行動・出来事）は入らない。履歴が空なら空配列
- [ ] 失敗を確かめる → 実装 → 通す
- [ ] `NARRATION_SYSTEM` の指示を差し替える：elapsed の言葉のまま／statChanges・trustChanges はターン全体の増減で、すべてを行動の結果にしない／recentEvents を描き直さない・主人公のいない場面を知っていたことにしない／premise の出来事の瞬間を描き直さない／能力は abilities の呼び方のまま／地の文は常体・主人公は「あなた」、台詞は自由
- [ ] コミット

### Task 3: 導入文と能力名の指示

**Files:** Modify `src/server/simulation/prompts.ts`

- [ ] `WORLD_SETUP_SYSTEM`：title・rules で premise の言葉（能力や出来事の呼び方）を言い換えない
- [ ] `INITIAL_WORLD_SYSTEM`：protagonist.abilities の名前は premise の言葉を使う（言い換えない）／openingNarrative の地の文は常体・主人公は「あなた」、台詞は自由
- [ ] `npm run typecheck && npm run lint && npm test` → コミット

### Task 4: 9Bで確かめる

- [ ] `npm run try:setup`（能力名が premise の言葉か）・`npm run try:turn -- normal`
- [ ] ブラウザで新規作成 → 同じ能力を複数ターン使う → 長い期間を選んで決断で止まるケース。能力名が保たれたか・初めての発見を繰り返さないか・経過時間が合うかを記録する
