# 試遊2回目の修正 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 試遊2回目で見つかった13件（不具合3・物語4・細かい点6）を、契約を変えない段（1・2）と契約を変える段（3）に分けて直す。

**Architecture:** 何が起きたかはプログラム（`src/lib/engine`）が決め、AIは書くだけ、という今の分担のまま直す。画面のロジックは `src/lib/turn` に純粋な関数として切り出してテストする（コンポーネントのテストは無い）。能力の出番は内部の状態（`premiseLastSeenTurn`・`premiseLastSeenAt`）でプログラムが追い、選択肢の生成スキーマと世界の出来事のタネに反映する。

**Tech Stack:** Next.js 16 / TypeScript / zod / Vitest（`src/**/*.test.ts`、node 環境）

**Spec:** `docs/superpowers/specs/2026-12-19-playtest-fixes-2-design.md`

## Global Constraints

- 契約（`src/contracts/`）は段3でだけ変える。変えたら `npm run openapi` で `docs/openapi.json` を作り直し、一緒にコミットする。`docs/openapi.json`・`src/generated/` は手で編集しない
- コメント・エラーメッセージ・UIの文言は日本語。`any` を使わない
- LLMは `getWorldLineAi()` 経由だけ。作り直し・タイムアウトは gateway に任せる（呼び出し側でリトライを足さない）
- `AI_PROVIDER=mock` で動くままにする。`WorldLineAi` の入出力を変えたら `mock.ts` と `mock.test.ts` も直す
- 数値は0〜100の整数（`clampScore`）。プロンプトのシステム部分は状態によらず同じ文字列にする（キャッシュのため）
- 値を変えるテスト（5の配役・8の信頼の戻り）は新しい決まりに合わせて直し、直したテストを報告する。それ以外のテストは消さない・skip しない・期待値を実装に合わせて書き換えない
- 実機のLLMは予算の記録（`.measure/ai-budget.json`）を通る経路だけで、Task 14 の回数だけ
- 各タスクの最後に `npm run typecheck`・`npm run lint`・`npm test` を通してからコミットする。コミットの末尾に `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- ブランチは `fix/playtest-2`（設計書のコミット済み）

## 設計書から実装で決めたこと（2026-12-19 人間のレビューで直した版）

能力は「物語に出た」と「実際に発動した」を分けて追う。

- **出番の間隔**：`premiseLastSeenTurn`（任意の整数。無ければ 0＝導入で出た）。ルール違反でない use_ability の行動と、採用した `world_change` の出来事の両方で更新する。強制の判定（丸2ターン）だけに使う
- **同じ日の発動**：`abilityLastActivatedAt`（任意。ISO の日時か null）。**ルール違反でない use_ability の行動だけ**で更新する（`world_change` の余波では更新しない＝その日の分を消費しない）
  - 値が日時：その日（文字どおりの日付）はもう発動した。別の日なら使える
  - null：記録を始めてから発動していない（使える）
  - 無い（undefined）：分からない（古い状態）。「使える」と断定しない
- **新しい世界線**：`buildInitialWorld` は `premiseLastSeenTurn: 0`・`abilityLastActivatedAt: null`（導入では発動したと記録しない）
- **古い世界線**：`abilityLastActivatedAt` が無い状態でターンを進め、ターンの終わりの日付が始めの日付と違い、そのターンに発動が無ければ、null にする（次の日からは分かるので記録を始める）
- **世界の出来事は能力を発動させない**：発動は主人公の行動（use_ability）だけ。`world_change` は premise の働きが周りや生活に出る場面か、これまでの能力の余波を描く。プログラムは出来事の本文から発動を読み取れないので、こう決めて「同じ日の発動」の記録とずらさない。そのため、設計書の「世界の出来事のAIに abilityAvailable を渡す」はやめる（渡す必要が無くなる）
- **選択肢の能力の決まり**（`abilityChoiceRule`）

  | 状態 | 決断待ちでない | 決断待ち |
  |---|---|---|
  | 能力が無い | `none`（決まりなし） | `none` |
  | 今日まだ（null か別の日） | `require`（use_ability ちょうど1件） | `optional`（0〜1件。4件すべて問いへの答え） |
  | 今日もう発動・分からない | `forbid`（0件。1件は発動しない能力の案） | `forbid`（0件） |

- **最初の選択肢**：初期の世界の生成スキーマで use_ability を出させない（能力があれば1件は発動しない能力の案）。これは選択肢を抑えるだけで、発動の記録とは別
- **自由入力の読み替え**：AIにゲーム内の日時（曜日つき）と `abilityLastActivatedAt`（日時・null・"不明"）を渡し、回数・頻度のルールに反するかを判定させる

## Review Focus

- 保存済みの古い世界線（`premiseLastSeenTurn`・`abilityLastActivatedAt`・`ruleViolation` が無い状態）を読み込んで、そのまま次のターンへ進められ、use_ability を必須にしない → Task 9・13 にテスト
- 保留中の決断があるターンは、4件すべてが問いへの答えで、今日もう発動した能力の案は出さない（`forbid`）、まだなら任意（`optional`） → Task 9・11 にテスト
- 自由入力の能力がルール違反だったときは、能力が出たことにしない（`premiseLastSeenTurn`・`abilityLastActivatedAt` を変えず、強制も止めない） → Task 13 にテスト
- `world_change` の出来事を採用しても、その日の能力は使えるまま（`abilityLastActivatedAt` は変わらない） → Task 13 にテスト
- 夜に「数時間」進めた（21:00 から 0.25日）とき、8〜22時の枠が1つしかなくても出来事の時刻が決まる → Task 3 にテスト
- 送っている途中にもう一度押す・すぐ別のターンへ移る → 古い送信の終わりが新しい表示を解除しない（Task 1 にテスト）

---

## 段1：画面とエンジンだけ（契約を変えない）

### Task 1: 送っている状態（#1）

**Files:**
- Create: `src/lib/turn/send-tracker.ts`
- Test: `src/lib/turn/send-tracker.test.ts`
- Modify: `src/components/screens/turn-screen.tsx`

**Interfaces:**
- Produces:
  - `type SendTracker = { start(): number; finish(id: number): boolean; reset(): void; readonly current: number | null }`（`finish` は id が今の送信のときだけ解除して true）
  - `createSendTracker(): SendTracker`
  - `showPendingNotice(input: { pending: boolean; phase: AdvanceView["phase"]; sending: boolean }): boolean`

- [ ] **Step 1: Write the failing test**

```ts
describe("createSendTracker", () => {
  it("今の送信だけが解除できる", () => {
    const t = createSendTracker();
    const a = t.start();
    const b = t.start();
    expect(t.finish(a)).toBe(false);
    expect(t.current).toBe(b);
    expect(t.finish(b)).toBe(true);
    expect(t.current).toBeNull();
  });
  it("reset で送っていない状態に戻り、古い送信の finish は何もしない", () => {
    const t = createSendTracker();
    const a = t.start();
    t.reset();
    expect(t.current).toBeNull();
    expect(t.finish(a)).toBe(false);
  });
});
describe("showPendingNotice", () => {
  it("送っている間は出さない", () => expect(showPendingNotice({ pending: true, phase: "idle", sending: true })).toBe(false));
  it("送っていない・idle・保存した一式あり なら出す", () => expect(showPendingNotice({ pending: true, phase: "idle", sending: false })).toBe(true));
  it("running なら出さない", () => expect(showPendingNotice({ pending: true, phase: "running", sending: false })).toBe(false));
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/turn/send-tracker.test.ts` → FAIL（モジュールが無い）
- [ ] **Step 3: Implement** `send-tracker.ts`（番号は1から増やす）
- [ ] **Step 4: Run** 同じコマンド → PASS
- [ ] **Step 5: 画面に組み込む**（`turn-screen.tsx`）
  - `const [tracker] = useState(createSendTracker)` と `const [sending, setSending] = useState(false)`
  - `send` の最初で `const id = tracker.start(); setSending(true)`、`try` 全体を `finally { if (tracker.finish(id)) setSending(false) }` で包む（成功・同意を断った・失敗・中断のすべて）
  - ターンを読み直す effect（`setView(initialView())` をしている所）で `tracker.reset(); setSending(false)`
  - お知らせの条件を `showPendingNotice({ pending: pending !== null, phase: view.phase, sending })` に替える
  - `ChoiceList` の `disabled` に `|| sending` を足す（「自分で行動を書く」も ChoiceList の中なので一緒に止まる）
- [ ] **Step 6: typecheck・lint・test → Commit** `fix(ui): ターンを送り始めてから進み始めるまで「まだ届いていません」を出さない`

### Task 2: 背景は最後の段落を文の後ろから探す（#6）

**Files:**
- Modify: `src/lib/pixel/scene.ts`（`pickBackground`）
- Test: `src/lib/pixel/scene.test.ts`

**Interfaces:**
- Produces: `findBackgroundFromEnd(text: string, placesOnly?: boolean): KeywordBackground | null`（モジュール内。「。」と改行で文に分け、最後の文から順に今の `findBackground` を当てる）

- [ ] **Step 1: Write the failing test**

```ts
it("否定で出た場所より、最後の文の場所を使う（カフェの導入が学校にならない）", () => {
  const narrative = "大学の講義もいつもの通学もないあなたは、初めて入るカフェの窓際に腰を下ろしていた。あなたは、聞こえた言葉を抱えたまま、店内の様子をもう一度見渡す。";
  expect(pickBackground({ eventHistory: [], currentDate: "2026-12-19T09:00:00+09:00", narrative })).toBe("indoor");
});
it("最後の文に場所が無ければ、前の文を後ろから探す", () => {
  const narrative = "あなたは病院の待合室にいた。名前が呼ばれるのを待つ。";
  expect(pickBackground({ eventHistory: [], currentDate: "2026-12-19T09:00:00+09:00", narrative })).toBe("hospital-waiting");
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/pixel/scene.test.ts` → 1件目が FAIL（`campus`）
- [ ] **Step 3: Implement**：`pickBackground` で最後の段落を探すところ（world_change の分岐も含む）を `findBackgroundFromEnd` にする。行動の記録・全体から探すところは今のまま
- [ ] **Step 4: Run** → PASS（既存の scene のテストも通る）
- [ ] **Step 5: Commit** `fix(scene): 背景は最後の段落を文の後ろから探す`

### Task 3: 世界の出来事の時刻と、身近な人1人のときの配役（#6・#5）

**Files:**
- Modify: `src/lib/engine/time.ts`、`src/lib/engine/world-events.ts`、`src/server/simulation/turn.ts`（`pickCandidatesDay` の呼び出しに開始日時を渡す）
- Test: `src/lib/engine/time.test.ts`、`src/lib/engine/world-events.test.ts`

**Interfaces:**
- Produces（`time.ts`）：
  - `localHour(iso: string): number | null`（`game-date.ts` と同じく文字どおりの時刻を読む。engine は pixel に依存しない）
  - `sameLocalDay(a: string, b: string): boolean`（文字どおりの日付部分が同じか）
- Produces（`world-events.ts`）：
  - `pickEventDay(days: number, rng: Rng, start?: string): number`（start があれば、6時間刻みの枠 `k/4`（k=0..days*4）のうち `localHour(addDays(start, k/4))` が 8〜22 のものから選ぶ。無ければ 0）
  - `pickCandidatesDay(seed: WorldEventSeed, days: number, rng: Rng, start?: string): number`（反応のタネは `REACTION_EVENT_DAY`。ただし start から見てその時刻が 8〜22 の外なら 0）
  - 定数 `SINGLE_REGISTERED_CHANCE = 0.5`

- [ ] **Step 1: Write the failing tests**

```ts
// time.test.ts
it("localHour・sameLocalDay は文字どおりに読む", () => {
  expect(localHour("2026-12-21T03:00:00+09:00")).toBe(3);
  expect(sameLocalDay("2026-12-21T03:00:00+09:00", "2026-12-21T23:00:00+09:00")).toBe(true);
  expect(sameLocalDay("2026-12-21T23:00:00+09:00", "2026-12-22T00:00:00+09:00")).toBe(false);
});
// world-events.test.ts
it("出来事の時刻は 8〜22時の枠から選ぶ", () => {
  const start = "2026-12-19T15:00:00+09:00"; // 1日 → 15:00, 21:00, 03:00, 09:00, 15:00
  for (let i = 0; i < 50; i++) {
    const d = pickEventDay(1, seededRng(i), start);
    expect([0, 0.25, 0.75, 1]).toContain(d);
  }
});
it("夜に数時間進めても時刻が決まる（枠が無ければ最初の枠）", () => {
  expect(pickEventDay(0.25, seededRng(1), "2026-12-19T23:00:00+09:00")).toBe(0);
});
it("反応の時刻が夜中なら行動と同じ時刻にする", () => {
  const seed = { ...reactionSeedFixture, reactsToAction: true };
  expect(pickCandidatesDay(seed, 1, seededRng(1), "2026-12-19T21:00:00+09:00")).toBe(0);
  expect(pickCandidatesDay(seed, 1, seededRng(1), "2026-12-19T09:00:00+09:00")).toBe(REACTION_EVENT_DAY);
});
it("身近な人が1人のとき、外れたら未登録の人物だけから選ぶ（いなければ人物なし）", () => {
  // 登録1人＋未登録1人：両方が選ばれ、登録した人の割合が約0.5
  // 登録1人だけ：外れた回は characterIds が []
});
```

（最後のテストは、反応にならない行動（`kind: "talk"`, `approach: "normal"`）で 400 回 `chooseWorldEventSeed` を回し、`withoutProtagonist` でない回の人物を数える。割合は 0.4〜0.6。既存の「登録した人を選ぶ確率」を確かめるテストがあれば、この決まりに合わせて直し、報告する）

- [ ] **Step 2: Run** `npx vitest run src/lib/engine/time.test.ts src/lib/engine/world-events.test.ts` → FAIL
- [ ] **Step 3: Implement**
  - `time.ts` に `localHour`・`sameLocalDay`
  - `pickEventDay`・`pickCandidatesDay` に `start` を足す（`start` が無いときの動きは今のまま）
  - `chooseWorldEventSeed` の人物の選び方：登録した人がちょうど1人なら `rng() < SINGLE_REGISTERED_CHANCE` でその人、外れたら未登録の人物から1人、いなければ `[]`。2人以上・0人は今のまま。反応のタネ（`reactionSeed`）は変えない
  - `turn.ts`：`pickCandidatesDay(seed, days, rng, start.currentDate)`
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `fix(engine): 世界の出来事は昼の時間帯に起こし、身近な人1人のときの配役を直す`

### Task 4: 信頼の戻りは下がるだけ（#8）

**Files:**
- Modify: `src/lib/engine/time.ts`（`advanceTime`）
- Test: `src/lib/engine/time.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
it("信頼は、50より高いときだけゆっくり下がり、50以下は変わらない", () => {
  const s = stateWithTrust([80, 50, 40]);
  const next = advanceTime(s, 30);
  expect(next.characters[0].trust).toBeLessThan(80);
  expect(next.characters[0].trust).toBeGreaterThanOrEqual(50);
  expect(next.characters[1].trust).toBe(50);
  expect(next.characters[2].trust).toBe(40);
});
```

- [ ] **Step 2: Run** → FAIL（40 が上がる）
- [ ] **Step 3: Implement**：`advanceTime` の信頼の行を `if (c.trust > TRUST_TARGET) c.trust = drift(...)` にする（コメントも「関わらないうちは上がらない」に直す）
- [ ] **Step 4: Run** → PASS。既存の「信頼が中間へ戻る（下から上がる）」を確かめるテスト（`time.test.ts` 91行目付近の `slow`）が落ちたら、新しい決まりに合わせて直し、報告に書く
- [ ] **Step 5: Commit** `fix(engine): 会っていない人の信頼は時間で上がらないようにする`

### Task 5: 分岐の木を大きく見る（#12）

**Files:**
- Modify: `src/components/turn/branch-tree.tsx`

**Interfaces:**
- Produces: `BranchTree` に `scale?: number`（既定 1。`CELL_X`・`CELL_Y`・`PAD`・`DOT`・`LABEL_SPACE` と当たり判定の大きさに掛ける）と `expandable?: boolean`（既定 true）を足す

- [ ] **Step 1: Implement**：`expandable` のとき、木の右上に「大きく見る」ボタン。押すと `src/components/ui/dialog.tsx` のダイアログで `<BranchTree scale={1.6} expandable={false} …/>` を出す（同じ `nodes`・`currentId`・`onOpen`。`onOpen` したらダイアログを閉じる）。モバイルの木（`mobile-dock.tsx`）も同じ部品なのでそのまま使える
- [ ] **Step 2: 開発サーバー（`web-mock`）でターン画面を開き、ダイアログが開く・点を選べる・ターンを開くとダイアログが閉じて移る、を確かめる**
- [ ] **Step 3: typecheck・lint・test → Commit** `feat(ui): 分岐の木を大きく見られるようにする`

### Task 6: 状態確認のモデル一覧とキャッシュ（#13）

**Files:**
- Modify: `src/server/ai/health.ts`、`src/app/api/system/health/route.ts`
- Test: `src/server/ai/health.test.ts`

**Interfaces:**
- Produces（`health.ts`）：
  - `checkLlmCached(provider: LlmProvider, options?: { now?: number; fetchImpl?: typeof fetch }): Promise<Status>`（接続の確認の結果だけを provider ごとに 60 秒キャッシュ）
  - `clearLlmHealthCache(): void`（テスト用）
  - `forPublic(status: Status, nodeEnv: string | undefined): Status`（`"production"` なら `availableModels: []`）
  - 定数 `HEALTH_CACHE_MS = 60_000`

- [ ] **Step 1: Write the failing tests**

```ts
it("本番ではモデル一覧を返さない", () => {
  expect(forPublic({ llm: "READY", configuredModel: "m", availableModels: ["a", "b"] }, "production").availableModels).toEqual([]);
  expect(forPublic({ llm: "READY", configuredModel: "m", availableModels: ["a"] }, "development").availableModels).toEqual(["a"]);
});
it("接続の確認は60秒キャッシュし、過ぎたら取り直す", async () => {
  clearLlmHealthCache();
  const fetchImpl = vi.fn(/* 今のテストと同じモデル一覧の応答 */);
  await checkLlmCached("openai", { now: 0, fetchImpl });
  await checkLlmCached("openai", { now: 59_999, fetchImpl });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  await checkLlmCached("openai", { now: 60_000, fetchImpl });
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
```

- [ ] **Step 2: Run** `npx vitest run src/server/ai/health.test.ts` → FAIL
- [ ] **Step 3: Implement**：`route.ts` は `aiProvider()` を毎回読み（キャッシュしない）、mock でなければ `forPublic(await checkLlmCached(provider), process.env.NODE_ENV)` を返す
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `fix(api): 状態確認は本番でモデル一覧を返さず、接続の確認を60秒キャッシュする`

## 段2：プロンプトと文言だけ（契約を変えない）

### Task 7: 世界の出来事・描写・初期の世界・顔ぶれの指示（#2・#5・#6・#9・#10）

**Files:**
- Modify: `src/server/simulation/prompts.ts`
- Test: `src/server/simulation/prompts.test.ts`

- [ ] **Step 1: Write the failing tests**（システム部分の文字列に、次が入っていること）
  - `WORLD_EVENT_SYSTEM`（`buildWorldEventPrompt(...).system`）：`world_change` の意味（「premise が働く、またはその余波」）、「premise 以外の不思議な現象は、どのカテゴリでも起こさない」、「recentEvents と同じ物・同じ話題を繰り返さない」
  - `NARRATION_SYSTEM`：「最後の段落の場所は、その曜日・時間帯にあなたがいて自然な場所」「深夜・早朝は原則自宅」「回数や条件の説明を付けて呼ばない」
  - `INITIAL_WORLD_SYSTEM`：abilities は「15字以内の短い名前」「回数・条件はルールに書く」、relationship に「今朝・さっき・昨日」のような時間の言葉を書かない
  - `CAST_CHANGE_SYSTEM`：relationship に時間の言葉を書かない
  - どのシステム部分にも状態の値が入っていない（今のテストの決まりと同じ）
- [ ] **Step 2: Run** `npx vitest run src/server/simulation/prompts.test.ts` → FAIL
- [ ] **Step 3: Implement**：各システム部分に指示を足す。カテゴリの意味は7種すべてを1行ずつ（protagonist / world_change / relationship / society / daily / accident / past_effect）
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `fix(ai): 世界の出来事でルール外の超常現象を起こさせず、場所・能力の呼び方・関係の説明を直す`

### Task 8: 人物像の推測と、空のときの文言・関係の最近の変化（#3・#9）

**Files:**
- Modify: `src/server/simulation/prompts.ts`（`PERSONA_INFERENCE_SYSTEM`）、`src/components/screens/me-screen.tsx`、`src/lib/copy.ts`、`src/lib/turn/character-note.ts`、`src/components/turn/characters-panel.tsx`
- Test: `src/server/simulation/prompts.test.ts`、`src/lib/turn/character-note.test.ts`

**Interfaces:**
- Produces：`latestRelationshipChangeOf(character: { relationship: { recentChanges: string[] } }): string | null`（最後の1件を trim。空なら null）。`copy.ts` に `INFER_EMPTY_NOTICE = "AIが新しく読み取れたことはありませんでした。「もう一度推測する」か、このまま進めます。"`

- [ ] **Step 1: Write the failing tests**
  - 推測の指示に「known が3件未満なら、3件ほどを目安に控えめな推測を出す」「根拠が薄いとき・否定された内容の言い換えしか無いときは0件でよい」が入り、「新しく推測できることが無ければ空」は無い
  - `latestRelationshipChangeOf({ relationship: { recentChanges: ["a", " b "] } })` が `"b"`、空配列で `null`
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
  - `me-screen.tsx`：推測が成功したあと、否定されていない項目が0件なら `inferredEmpty` を true（次の推測を始めたら false）。0件のときの文言を、`inferredEmpty` なら `INFER_EMPTY_NOTICE`、そうでなければ今の「まだ項目がありません。」
  - `characters-panel.tsx`：関係の説明の下に、`latestRelationshipChangeOf(c)` があれば「最近：…」を小さく添える
- [ ] **Step 4: Run** → PASS。開発サーバー（`web-mock`）で人物の欄の見た目を確かめる
- [ ] **Step 5: Commit** `fix: 人物像の推測が空になりにくくし、空のときの案内と関係の最近の変化を出す`

**段2の終わり（ここで出せる）**：typecheck・lint・test と `npm run build` を通し、その時点のコミットを記録に残す（段3が間に合わなければ、そこまでで PR を出せる）。人間の承認済みなので止まらずに段3へ進む。

## 段3：契約・内部の状態を変える

必須の引数を足すコミットでは、その引数を使う呼び出し元（`src/server/simulation/turn.ts`・`scripts/try-probe.mts`・`scripts/try-simulation.mts`・`scripts/try-turn.mts`・テスト）も同じコミットで直す（型が壊れた途中のコミットを作らない。`scripts/*.mts` も typecheck の対象）。

### Task 9: 能力の出番・発動の記録と、ルール違反の記録（エンジン・契約）（#4・#11）

**Files:**
- Create: `src/lib/engine/premise.ts`
- Test: `src/lib/engine/premise.test.ts`、`src/lib/engine/action.test.ts`、`src/lib/engine/relations.test.ts`、`src/server/world.test.ts`
- Modify: `src/lib/engine/schema.ts`（`WorldState`・`EventRecord`）、`src/lib/engine/action.ts`（`applyAction`）、`src/lib/engine/relations.ts`（`buildInitialWorld`）、`src/server/world.ts`（`toPublicState`）、`docs/openapi.json`（生成）

**Interfaces:**
- Produces（`schema.ts`）：
  - `WorldState` に `premiseLastSeenTurn: z.number().int().min(0).optional()`・`abilityLastActivatedAt: z.string().nullable().optional()`（どちらも公開しない）
  - `EventRecord` に `ruleViolation: z.literal(true).optional()`（true のときだけ入れる）
- Produces（`premise.ts`）：
  - `type AbilityStatus = "available" | "used" | "unknown"`
  - `abilityStatusAt(state: WorldState, at: string): AbilityStatus`（undefined → unknown、null → available、日時 → `sameLocalDay(値, at)` なら used、違えば available）
  - `type AbilityChoiceRule = "require" | "optional" | "forbid" | "none"`
  - `abilityChoiceRule(state: WorldState): AbilityChoiceRule`（「設計書から実装で決めたこと」の表のとおり。日付は `state.currentDate`）
  - `isPremiseDue(start: WorldState): boolean`（`start.turn - (start.premiseLastSeenTurn ?? 0) >= 2`）
  - `markPremiseSeen(state: WorldState, turn: number): WorldState`・`markAbilityActivated(state: WorldState, at: string): WorldState`（どちらも元を変えない）
  - `startAbilityRecordIfKnown(start: WorldState, end: WorldState, activated: boolean): WorldState`（end の `abilityLastActivatedAt` が undefined・`activated` が false・`!sameLocalDay(start.currentDate, end.currentDate)` なら null にした複製、それ以外は end のまま）
  - 定数 `PREMISE_MASTERY_GAIN = 2`
- Produces（`action.ts`）：`applyAction(state, intent, outcome, at, options?: { causeEventIds?: string[]; ruleViolation?: boolean })`。`ruleViolation` が true なら行動の記録に `ruleViolation: true`（任意の引数なので呼び出し元は壊れない）
- Produces（`relations.ts`）：`buildInitialWorld` の状態に `premiseLastSeenTurn: 0`・`abilityLastActivatedAt: null`

- [ ] **Step 1: Write the failing tests**

```ts
// premise.test.ts
it("abilityStatusAt：記録なしは unknown、null は available、同じ日は used、別の日は available", () => {
  expect(abilityStatusAt(base, "2026-12-19T09:00:00+09:00")).toBe("unknown");
  expect(abilityStatusAt({ ...base, abilityLastActivatedAt: null }, "2026-12-19T09:00:00+09:00")).toBe("available");
  const used = markAbilityActivated(base, "2026-12-19T09:00:00+09:00");
  expect(abilityStatusAt(used, "2026-12-19T21:00:00+09:00")).toBe("used");
  expect(abilityStatusAt(used, "2026-12-20T09:00:00+09:00")).toBe("available");
});
it("abilityChoiceRule の表", () => {
  // 能力なし → none（決断待ちでも）
  // available・決断なし → require / available・決断待ち → optional
  // used・決断なし → forbid / used・決断待ち → forbid / unknown → forbid
});
it("isPremiseDue：丸2ターン出ていなければ true、古い状態は 0 とみなす", () => {
  expect(isPremiseDue({ ...base, turn: 2, premiseLastSeenTurn: 0 })).toBe(true);
  expect(isPremiseDue({ ...base, turn: 1, premiseLastSeenTurn: 0 })).toBe(false);
  expect(isPremiseDue({ ...base, turn: 2 })).toBe(true);
});
it("startAbilityRecordIfKnown：古い状態で日をまたぎ、発動が無ければ null にする", () => {
  // 日をまたいだ・発動なし → null / 同じ日 → undefined のまま / 発動あり → end のまま / すでに記録あり → end のまま
});
it("古い状態（新しい項目なし）も WorldState として読める", () => {
  const { premiseLastSeenTurn, abilityLastActivatedAt, ...old } = fixtureState;
  expect(WorldState.safeParse(old).success).toBe(true);
});
// action.test.ts
it("ルール違反の行動の記録には ruleViolation が付き、ふつうの行動には付かない", () => {});
// relations.test.ts
it("新しい世界線は premiseLastSeenTurn 0・abilityLastActivatedAt null で始まる", () => {});
// world.test.ts
it("公開の状態に ruleViolation は出て、premiseLastSeenTurn・abilityLastActivatedAt は出ない", () => {});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/engine src/server/world.test.ts` → FAIL
- [ ] **Step 3: Implement**（上の Interfaces どおり。`toPublicState` の eventHistory に `...(e.ruleViolation ? { ruleViolation: true as const } : {})`）
- [ ] **Step 4: `npm run openapi`** で `docs/openapi.json` を作り直す
- [ ] **Step 5: Run** `npm test` → PASS（openapi の鮮度も）
- [ ] **Step 6: Commit**（`docs/openapi.json` も一緒に）`feat(engine): 能力の出番・発動とルール違反を記録する`

### Task 10: ルール違反の理由を結果の欄に出す（#11）

**Files:**
- Modify: `src/lib/turn/turn-result.ts`、`src/components/turn/turn-result-card.tsx`、`src/lib/copy.ts`
- Test: `src/lib/turn/turn-result.test.ts`

**Interfaces:**
- Consumes：公開の `eventHistory[].ruleViolation`（Task 9）
- Produces：`TurnResult` に `ruleViolation: boolean`。`copy.ts` に `RULE_VIOLATION_NOTE = "世界のルール上できない行動でした"`

- [ ] **Step 1: Write the failing test**：行動の記録に `ruleViolation: true` があるターンで `turnResultOf(...).ruleViolation === true`、無ければ false
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**：結果の欄で、行動の文の下に `RULE_VIOLATION_NOTE` を添える
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat(ui): ルール違反で失敗したとき、結果の欄に理由を出す`

### Task 11: ターン後の選択肢を4件・能力の決まり・目標つきにする（#4・#5・#7）

**Files:**
- Modify: `src/contracts/ai.ts`（`ChoicesOutput`）、`src/lib/engine/action-schema.ts`（`buildChoicesOutputSchema`）、`src/lib/engine/tidy.ts`、`src/server/ai/port.ts`（`ProposeChoicesInput`）、`src/server/ai/llm.ts`、`src/server/ai/mock.ts`、`src/server/simulation/prompts.ts`（`CHOICES_SYSTEM`・`buildChoicesPrompt`）、**呼び出し元**：`src/server/simulation/turn.ts`（`abilityRule: abilityChoiceRule(state)` を渡し、返った goals を `tidyGoals` して1件以上なら `currentGoals` を差し替える）、`scripts/try-probe.mts`（`abilityRule: abilityChoiceRule(state)`）
- Test: `src/lib/engine/action-schema.test.ts`、`src/lib/engine/tidy.test.ts`、`src/server/ai/mock.test.ts`、`src/server/simulation/prompts.test.ts`、`src/server/simulation/turn.test.ts`

**Interfaces:**
- Consumes：`AbilityChoiceRule`・`abilityChoiceRule`（Task 9）
- Produces：
  - `ChoicesOutput = z.object({ choices: ChoiceList, goals: z.array(z.string().trim().min(1).max(40)).max(3) })`
  - `buildChoicesOutputSchema(state: WorldState, options: { abilityRule: AbilityChoiceRule })`：choices は**ちょうど4件**、すべて `validateIntent(intent, state)` が空、かつ相手が要る行動（talk・reveal・help・confront）に相手がいる、文言が重ならない。use_ability の件数：`require` はちょうど1、`optional` は0〜1、`forbid` は0、`none` は問わない。goals は上の形
  - `ProposeChoicesInput` に `abilityRule: AbilityChoiceRule`（必須）
  - `tidyGoals(goals: string[]): string[]`（trim・空を捨てる・重複を捨てる・先頭3件）

- [ ] **Step 1: Write the failing tests**

```ts
// action-schema.test.ts
it("4件ちょうどでないと弾く", () => {});
it("use_ability の件数：require は1件、optional は0〜1件、forbid は0件、none は問わない", () => {});
it("相手が要る行動に相手がいない選択肢は弾く", () => {});
it("goals は0〜3件・各40字以内", () => {});
// tidy.test.ts
it("tidyGoals は空白・空・重複を除き3件まで", () => expect(tidyGoals([" a ", "", "a", "b", "c", "d"])).toEqual(["a", "b", "c"]));
// mock.test.ts
it("mock の選択肢は4件で、require なら use_ability が1件、それ以外は0件。goals を返し、生成スキーマを通る", () => {});
// prompts.test.ts
it("選択肢の指示は4件・役割（能力・目標・自由2件）・abilityRule の4つの意味・ルールに反しない使い方・goals の作り方を含む", () => {});
it("buildChoicesPrompt のユーザー部分に abilityRule が入る", () => {});
// turn.test.ts
it("proposeChoices に渡る abilityRule はターンの終わりの状態から決まる", () => {});
it("goals: [\"x\"] なら currentGoals が [\"x\"]、goals: [] なら前の目標のまま", () => {});
```

- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
  - `CHOICES_SYSTEM` を設計書の「選択肢の作り方」に合わせて書き直す（4件の役割、`abilityRule`：require＝1件は use_ability（ルールに反しない使い方）／optional＝決断への答えとして能力を使う案を1件まで出してよい／forbid＝use_ability は出さず、決断待ちでなければ1件は発動しない能力の案／none＝能力の決まりなし。goals：描写のあとの主人公の目標0〜3件・各40字以内、主人公が知らないこと（unknownToProtagonist）を入れない、2件目の案は goals（0件なら currentGoals）のどれかを進める）
  - `buildChoicesPrompt` のユーザー部分に `abilityRule` を入れる
  - `llm.ts` の `proposeChoices` は `buildChoicesOutputSchema(input.state, { abilityRule: input.abilityRule })`
  - `mock.ts` の `proposeChoices` は4件（`require` なら1件を use_ability）と `goals`（`currentGoals` の先頭1件）
  - `turn.ts`：`previousChoiceLabels` は `input.choices.slice(0, 4)`
- [ ] **Step 4: Run** → PASS。`npm run typecheck`（scripts も含む）が通る
- [ ] **Step 5: `npm run openapi`**（ai.ts が openapi に出ないなら差分なし）→ lint・test → Commit `feat(ai): 選択肢を4件にし、能力の案と目標の更新を加える`

### Task 12: 最初の選択肢も4件・能力は発動しない案（#4）

**Files:**
- Modify: `src/lib/engine/initial-world-schema.ts`、`src/server/simulation/prompts.ts`（`INITIAL_WORLD_SYSTEM`）、`src/server/ai/mock.ts`（`createInitialWorld`）
- Test: `src/lib/engine/initial-world-schema.test.ts`、`src/server/ai/mock.test.ts`、`src/server/simulation/prompts.test.ts`

- [ ] **Step 1: Write the failing tests**
  - 生成のスキーマ：choices がちょうど4件、`isUsable` を通るものが4件（1件でも捨てられる出力は弾く）、use_ability を含む出力を弾く
  - 指示：「最初の選択肢を4件」「use_ability は出さない。能力があれば、1件は能力に関わる、発動を伴わない案」
  - mock の初期の世界は4件で、すべて使え、use_ability が無い
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**（`superRefine` に足す。今の「使える選択肢が2件」の検証は「4件すべて使える」に置き換える）
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat(ai): 最初の選択肢も4件にし、能力は発動しない案にする`

### Task 13: 能力の出番の強制と、自由入力の判定材料（#4）

**Files:**
- Modify: `src/server/simulation/turn.ts`、`src/lib/engine/world-events.ts`（`chooseWorldEventSeed` にカテゴリの指定。任意の引数）、`src/server/simulation/prompts.ts`（`INTERPRET_SYSTEM`・`buildInterpretActionPrompt`・`WORLD_EVENT_SYSTEM`）
- Test: `src/server/simulation/turn.test.ts`、`src/lib/engine/world-events.test.ts`、`src/server/simulation/prompts.test.ts`

**Interfaces:**
- Consumes：Task 9 の `premise.ts`
- Produces：`chooseWorldEventSeed(state, persona, actionEventId, rng, action?, options?: { category?: EventCategory })`（category があれば反応のタネにせず、そのカテゴリにする。任意の引数なので `try-simulation.mts` は変えずに通る）

- [ ] **Step 1: Write the failing tests**（mock の AI と固定の乱数で `runTurn` を最後まで回す）
  - 丸2ターン出ていない状態（`turn: 2`, `premiseLastSeenTurn: 0`, `abilityLastActivatedAt: null`）で能力を使わない選択肢を選ぶと、`worldEvent: "auto"` でも `proposeEvents` が呼ばれ、タネのカテゴリが `world_change`。採用されたら `premiseLastSeenTurn === 3`、習熟が +2（時間の戻りの分は別に計算して比べる）、`abilityLastActivatedAt` は null のまま
  - 同じ状態で、候補がすべて検証で落ちる（タネの外の人物を指す候補だけを返す AI を差し込む）と、出来事は無く、`premiseLastSeenTurn` は 0 のまま
  - `worldEvent: "never"` なら強制しない
  - ルール違反でない use_ability の行動なら `premiseLastSeenTurn` と `abilityLastActivatedAt`（行動の日時）を更新し、強制しない。ルール違反（`feasible: false`）なら両方とも更新せず、強制は止めない
  - 古い状態（`abilityLastActivatedAt` なし）で日をまたいだターンのあとは null、同じ日なら無いまま（`proposeChoices` に渡る abilityRule は `forbid`）
  - 読み替えの指示：ユーザー部分に `currentDate`（曜日つき）と `abilityLastActivatedAt`（日時・null・"不明"）が入り、システム部分に「回数・頻度のルールは currentDate と abilityLastActivatedAt で判断する。不明なら回数の制限では false にしない」が入る
  - 世界の出来事の指示：「world_change でも主人公の能力を新たに発動させない（発動は主人公の行動だけ）。premise の働きが周りや生活に出る場面か、これまでの能力の余波を描く」
- [ ] **Step 2: Run** `npx vitest run src/server/simulation src/lib/engine/world-events.test.ts` → FAIL
- [ ] **Step 3: Implement（`runTurn`）**
  1. 行動のあと：`const activated = intent.kind === "use_ability" && !ruleViolation`。activated なら `markPremiseSeen(state, start.turn + 1)` と `markAbilityActivated(state, start.currentDate)`。`applyAction` に `ruleViolation` を渡す
  2. `const premiseDue = isPremiseDue(start) && !activated`。`trigger = mode === "always" || (mode === "auto" && (premiseDue || shouldTriggerWorldEvent(...)))`
  3. タネ：`chooseWorldEventSeed(state, persona, applied.eventId, rng, intent, premiseDue ? { category: "world_change" } : undefined)`
  4. 採用した出来事が `world_change` なら、効果を当てたあとに `markPremiseSeen(…, start.turn + 1)` と習熟 `+PREMISE_MASTERY_GAIN`（`applyEffects` の `change_stat` で丸める）。`abilityLastActivatedAt` は変えない
  5. 時間を進めたあと（選択肢を作る前）：`state = startAbilityRecordIfKnown(start, state, activated)`
  - `mock.ts` の `proposeEvents` が `world_change` のタネにも候補を返すことを確かめる（今のままで足りるはず）
- [ ] **Step 4: Run** → PASS。`npm run typecheck`・`npm test` 全体も通す
- [ ] **Step 5: Commit** `feat(turn): 能力が丸2ターン出なければ world_change を生成し、自由入力の判定に発動の記録を渡す`

### Task 14: 測定の経路を予算の記録で包む

**Files:**
- Create: `src/server/measure/script-meter.ts`
- Test: `src/server/measure/script-meter.test.ts`
- Modify: `scripts/try-turn.mts`、`scripts/try-turn-cases.mts`、`scripts/try-setup.mts`、try-turn のケースのテスト（あれば）、`docs/setup.md`

**Interfaces:**
- Produces：
  - `scriptReserveYen(input: { modelId: string; structuredMaxTokens: number; attemptsPerStructured: number; structuredCalls: number; narrativeMaxTokens: number; narrativeCalls: number }): number | null`（`estimateCallYen(modelId, structuredMaxTokens) × attemptsPerStructured × structuredCalls + estimateCallYen(modelId, narrativeMaxTokens) × narrativeCalls`。どちらかの単価が分からなければ null）
  - `scriptMeter(provider: AiProviderName, calls: { structured: number; narrative: number }): { kind: "free" } | { kind: "unpriced" } | { kind: "metered"; ledger: BudgetLedger; modelId: string; reserveYen: number }`（gemini・openai は `BudgetLedger.open(DEFAULT_LEDGER_PATH, provider)` と `scriptReserveYen`（`attemptsPerStructured = config.structured.repairAttempts + 1`）。単価が分からなければ unpriced。mock・groq・lmstudio は free）
- 予約の数（作り直し込み）：
  - try:turn の1ターン：構造化3回（世界の出来事・顔ぶれ・選択肢）×最大2試行＝6試行＋描写1回。選択肢から進めるケースは、選択肢の行動の形が `validateIntent` を通ることを始める前に確かめる（通らないと読み替えの呼び出しが増え、予約を超える）。自由入力のケース（heavy）は構造化4回
  - try:setup の1回：構造化3回（推測・世界の提案・初期の世界）×最大2試行
- ケース `premise`：`baseState` を `turn: 2`・`premiseLastSeenTurn: 0`・`abilityLastActivatedAt: null` にし、能力を使わない選択肢を選び、`timeSkip: "day"`、`worldEvent: "auto"`。採用された出来事のカテゴリと本文を出す。**429 のやり直しをしない**（`premise` は 429 を失敗として記録して終える）

- [ ] **Step 1: Write the failing tests**：`scriptReserveYen` が「構造化1回の見積もり×2×3＋描写1回の見積もり」と一致する／単価の無いモデルで null／`scriptMeter("mock", …)` が free。try-turn のケースの一覧に `premise` があり、mock で回すと world_change の出来事が採用される
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**：`try-turn.mts`・`try-setup.mts` の1回ごとの実行を、metered なら `metered` で包む（予約が取れなければ送らずに「予算の残りが足りない」と出して終える。unpriced なら最初に「単価が分からないので送らない」と出して終了コード 1）。最後に予算の残りを出す。`docs/setup.md` の「`try:turn` は予算の記録を通らないので使わない」を「予算の記録を通る（作り直し込みで予約し、単価が分からなければ送らない）。課金したサービスでは回数を決めて使う」に直す
- [ ] **Step 4: Run** → PASS。mock で `npm run try:turn -- premise` と `npm run try:setup` が動く
- [ ] **Step 5: Commit** `chore(measure): try:turn・try:setup を予算の記録で包み、能力の出来事のケースを足す`

### Task 15: 実機と画面で確かめ、サーバーを入れ替える

- [ ] **Step 1:** `npm run typecheck`・`npm run lint`・`npm test` → すべて通る
- [ ] **Step 2: 実機（`AI_PROVIDER=openai`）**：`npm run try:setup` を1回（能力が短い名前か・最初の選択肢が4件で use_ability が無いか・推測の件数）、`npm run try:turn -- premise 2`（429 のやり直しなし。world_change が採用されたか・premise 以外の超常現象が無いか・選択肢4件と目標）。費用と予算の残りを記録する
- [ ] **Step 3: 本番のビルド**（`npm run build`）を `npm run start` で動かし、ブラウザで4〜5ターン遊ぶ：1のちらつきが消えた・4件の選択肢・目標が変わる・2ターン能力が出ないと出来事で出る・ルール違反の理由・木を大きく見る・背景。費用はリハーサル分として数える
- [ ] **Step 4:** 結果を人間に報告し、PR とサーバーの入れ替えの許可を取る（入れ替えは：古い `npm run start` を止める → `npm run build` → `npm run start`）
