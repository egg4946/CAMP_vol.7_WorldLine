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

## 設計書から実装で決めたこと（実行前に人間が確認する）

- **能力を「今日使ったか」の記録**：設計書は `premiseLastSeenTurn`（整数）だけを挙げているが、「同じゲーム内の日に出たか」を判定するには日時が要る（行動の記録には行動の種類が残らない）。そこで内部の状態に `premiseLastSeenAt`（ISO の日時、任意）も足す。どちらも公開の状態には出さない
- **最初の選択肢では能力を使う案を出さない**：導入で premise が起きた（多くの世界線で、導入の場面で能力が働く）ので、初期の世界は `premiseLastSeenTurn = 0`・`premiseLastSeenAt = startDate` で始め、最初の選択肢は「能力に関わる、発動を伴わない案」にする（設計書の「今日はもう出た」の扱いを導入にも当てはめる）。能力を試したい人は自由入力で書ける（ルール違反はAIが判定する）
- **古い状態**：`premiseLastSeenAt` が無ければ「今日はまだ」（使える）とみなす。`premiseLastSeenTurn` が無ければ 0

## Review Focus

- 保存済みの古い世界線（`premiseLastSeen*`・`ruleViolation` が無い状態）を読み込んで、そのまま次のターンへ進められる → Task 9 にテスト
- 保留中の決断があるターンは、4件すべてが問いへの答えで、能力の決まり（use_ability の必須・禁止）を使わない → Task 11 にテスト
- 自由入力の能力がルール違反だったときは、能力が出たことにしない（`premiseLastSeen*` を変えず、強制も止めない） → Task 13 にテスト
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

**段2の終わり（ここで出せる）**：typecheck・lint・test を通し、`npm run build` が通ることを確かめる。人間に「段1・2だけでPRを出してサーバーを入れ替えるか」を聞く。

## 段3：契約・内部の状態を変える

### Task 9: 能力の出番の記録と、ルール違反の記録（エンジン・契約）（#4・#11）

**Files:**
- Create: `src/lib/engine/premise.ts`
- Test: `src/lib/engine/premise.test.ts`、`src/lib/engine/action.test.ts`
- Modify: `src/lib/engine/schema.ts`（`WorldState`・`EventRecord`）、`src/lib/engine/action.ts`（`applyAction`）、`src/lib/engine/relations.ts`（`buildInitialWorld`）、`src/server/world.ts`（`toPublicState`）、`src/contracts/schemas.ts`（必要なら）、`docs/openapi.json`（生成）

**Interfaces:**
- Produces（`schema.ts`）：
  - `WorldState` に `premiseLastSeenTurn: z.number().int().min(0).optional()`・`premiseLastSeenAt: z.string().optional()`（公開しない）
  - `EventRecord` に `ruleViolation: z.literal(true).optional()`（true のときだけ入れる）
- Produces（`premise.ts`）：
  - `type AbilityChoiceRule = "require" | "forbid" | "none"`
  - `abilityAvailableAt(state: WorldState, at: string): boolean`（`premiseLastSeenAt` が無ければ true。あれば `!sameLocalDay(premiseLastSeenAt, at)`）
  - `isPremiseDue(start: WorldState): boolean`（`start.turn - (start.premiseLastSeenTurn ?? 0) >= 2`）
  - `markPremiseSeen(state: WorldState, turn: number, at: string): WorldState`（元を変えない）
  - `abilityChoiceRule(state: WorldState): AbilityChoiceRule`（abilities が空・保留中の決断ありなら `"none"`、`abilityAvailableAt(state, state.currentDate)` なら `"require"`、そうでなければ `"forbid"`）
  - 定数 `PREMISE_MASTERY_GAIN = 2`
- Produces（`action.ts`）：`applyAction(state, intent, outcome, at, options?: { causeEventIds?: string[]; ruleViolation?: boolean })`。`ruleViolation` が true なら行動の記録に `ruleViolation: true`
- Produces（`relations.ts`）：`buildInitialWorld` の状態に `premiseLastSeenTurn: 0`・`premiseLastSeenAt: input.startDate`

- [ ] **Step 1: Write the failing tests**

```ts
// premise.test.ts
it("同じ日に出ていれば使えない・別の日なら使える・記録が無ければ使える", () => {
  const s = markPremiseSeen(base, 1, "2026-12-19T09:00:00+09:00");
  expect(abilityAvailableAt(s, "2026-12-19T21:00:00+09:00")).toBe(false);
  expect(abilityAvailableAt(s, "2026-12-20T09:00:00+09:00")).toBe(true);
  expect(abilityAvailableAt(base, "2026-12-19T09:00:00+09:00")).toBe(true);
});
it("丸2ターン出ていなければ isPremiseDue", () => {
  expect(isPremiseDue({ ...base, turn: 2, premiseLastSeenTurn: 0 })).toBe(true);
  expect(isPremiseDue({ ...base, turn: 1, premiseLastSeenTurn: 0 })).toBe(false);
  expect(isPremiseDue({ ...base, turn: 2 })).toBe(true); // 古い状態は 0 とみなす
});
it("abilityChoiceRule", () => {
  // 能力なし → none、保留中の決断 → none、今日まだ → require、今日もう出た → forbid
});
it("古い状態（新しい項目なし）も WorldState として読める", () => {
  const { premiseLastSeenTurn, premiseLastSeenAt, ...old } = fixtureState;
  expect(WorldState.parse(old)).toBeTruthy();
});
// action.test.ts
it("ルール違反の行動の記録には ruleViolation が付き、ふつうの行動には付かない", () => { /* applyAction の結果の eventHistory.at(-1) */ });
```

（`toPublicState` のテストに、`ruleViolation` が公開の状態に出て、`premiseLastSeen*` が出ないことを足す。`buildInitialWorld` のテストに初期値を足す）

- [ ] **Step 2: Run** `npx vitest run src/lib/engine src/server/world` → FAIL
- [ ] **Step 3: Implement**（上の Interfaces どおり。`toPublicState` の eventHistory に `...(e.ruleViolation ? { ruleViolation: true as const } : {})`）
- [ ] **Step 4: `npm run openapi`** で `docs/openapi.json` を作り直す
- [ ] **Step 5: Run** `npm test` → PASS（openapi の鮮度も）
- [ ] **Step 6: Commit**（`docs/openapi.json` も一緒に）`feat(engine): 能力の出番とルール違反を記録する`

### Task 10: ルール違反の理由を結果の欄に出す（#11）

**Files:**
- Modify: `src/lib/turn/turn-result.ts`、`src/components/turn/turn-result-card.tsx`、`src/lib/copy.ts`
- Test: `src/lib/turn/turn-result.test.ts`

**Interfaces:**
- Consumes：公開の `eventHistory[].ruleViolation`（Task 9）
- Produces：`TurnResult` に `ruleViolation: boolean`。`copy.ts` に `RULE_VIOLATION_NOTE = "世界のルール上できない行動でした"`

- [ ] **Step 1: Write the failing test**：行動の記録に `ruleViolation: true` があるターンで `turnResultOf(...).ruleViolation === true`、無ければ false
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**：結果の欄で、成否の札の横（行動の文の下）に `RULE_VIOLATION_NOTE` を添える
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat(ui): ルール違反で失敗したとき、結果の欄に理由を出す`

### Task 11: ターン後の選択肢を4件・能力の決まり・目標つきにする（#4・#5・#7）

**Files:**
- Modify: `src/contracts/ai.ts`（`ChoicesOutput`）、`src/lib/engine/action-schema.ts`（`buildChoicesOutputSchema`）、`src/lib/engine/tidy.ts`、`src/server/ai/port.ts`（`ProposeChoicesInput`）、`src/server/ai/llm.ts`、`src/server/ai/mock.ts`、`src/server/simulation/prompts.ts`（`CHOICES_SYSTEM`・`buildChoicesPrompt`）
- Test: `src/lib/engine/action-schema.test.ts`、`src/lib/engine/tidy.test.ts`、`src/server/ai/mock.test.ts`、`src/server/simulation/prompts.test.ts`

**Interfaces:**
- Consumes：`AbilityChoiceRule`・`abilityChoiceRule`（Task 9）
- Produces：
  - `ChoicesOutput = z.object({ choices: ChoiceList, goals: z.array(z.string().trim().min(1).max(40)).max(3) })`
  - `buildChoicesOutputSchema(state: WorldState, options: { abilityRule: AbilityChoiceRule })`：choices は**ちょうど4件**、すべて `validateIntent(intent, state)` が空、かつ相手が要る行動（talk・reveal・help・confront）に相手がいる、文言が重ならない。`abilityRule` が `"require"` なら use_ability がちょうど1件、`"forbid"` なら0件。goals は上の形
  - `ProposeChoicesInput` に `abilityRule: AbilityChoiceRule`
  - `tidyGoals(goals: string[]): string[]`（trim・空を捨てる・重複を捨てる・先頭3件）

- [ ] **Step 1: Write the failing tests**

```ts
// action-schema.test.ts
it("4件ちょうどでないと弾く", () => { /* 3件の出力が safeParse で失敗 */ });
it("require のとき use_ability が1件でないと弾く・forbid のとき1件でもあれば弾く・none はどちらでもよい", () => {});
it("保留中の決断があるときは none（4件すべて問いへの答えでよい。use_ability の数を問わない）", () => {
  expect(abilityChoiceRule({ ...stateWithAbility, pendingDecision: { eventId: "e", question: "q" } })).toBe("none");
});
it("相手が要る行動に相手がいない選択肢は弾く", () => {});
it("goals は0〜3件・各40字以内", () => {});
// tidy.test.ts
it("tidyGoals は空白・空・重複を除き3件まで", () => expect(tidyGoals([" a ", "", "a", "b", "c", "d"])).toEqual(["a", "b", "c"]));
// mock.test.ts
it("mock の選択肢は4件で、require なら use_ability が1件、forbid なら0件。goals を返す", () => {});
// prompts.test.ts
it("選択肢の指示は4件・役割（能力・目標・自由2件）・abilityRule の意味・ルールに反しない使い方・goals の作り方を含む", () => {});
it("buildChoicesPrompt のユーザー部分に abilityRule が入る", () => {});
```

- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**
  - `CHOICES_SYSTEM` を設計書の「選択肢の作り方」に合わせて書き直す（4件の役割、`abilityRule`：require＝1件は use_ability（ルールに反しない使い方）／forbid＝use_ability は出さず、1件は能力の発動を伴わない能力に関わる案／none＝能力の決まりなし。goals：描写のあとの主人公の目標0〜3件・各40字以内、主人公が知らないこと（unknownToProtagonist）を入れない、2件目の案は goals（0件なら currentGoals）のどれかを進める）
  - `buildChoicesPrompt` のユーザー部分に `abilityRule` を入れる
  - `llm.ts` の `proposeChoices` は `buildChoicesOutputSchema(input.state, { abilityRule: input.abilityRule })`
  - `mock.ts` の `proposeChoices` は4件（`abilityRule === "require"` なら1件を use_ability、それ以外は use_ability なし）と `goals`（例：`["${最初の目標}"]`）を返す
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: `npm run openapi`**（ai.ts が openapi に出ないなら差分なし）→ typecheck・lint・test → Commit `feat(ai): 選択肢を4件にし、能力の案と目標の更新を加える`

### Task 12: 最初の選択肢も4件・能力は発動しない案（#4）

**Files:**
- Modify: `src/lib/engine/initial-world-schema.ts`、`src/server/simulation/prompts.ts`（`INITIAL_WORLD_SYSTEM`）、`src/server/ai/mock.ts`（`createInitialWorld`）
- Test: `src/lib/engine/initial-world-schema.test.ts`、`src/server/ai/mock.test.ts`、`src/server/simulation/prompts.test.ts`

- [ ] **Step 1: Write the failing tests**
  - 生成のスキーマ：choices がちょうど4件、`isUsable` を通るものが4件（1件でも捨てられる出力は弾く）、`protagonist.abilities` が空でなければ use_ability を含む出力を弾く
  - 指示：「最初の選択肢を4件」「能力があれば、1件は能力に関わる、発動を伴わない案（導入で今日の分は出たとみなす）」
  - mock の初期の世界は4件で、すべて使える
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**（`superRefine` に足す。今の「使える選択肢が2件」の検証は「4件すべて使える」に置き換える）
- [ ] **Step 4: Run** → PASS
- [ ] **Step 5: Commit** `feat(ai): 最初の選択肢も4件にし、導入では能力を発動しない案にする`

### Task 13: ターンの組み立てに組み込む（#4・#7）

**Files:**
- Modify: `src/server/simulation/turn.ts`、`src/lib/engine/world-events.ts`（`chooseWorldEventSeed` にカテゴリの指定）、`src/server/ai/port.ts`（`ProposeEventsInput`）、`src/server/simulation/prompts.ts`（`buildWorldEventPrompt`・`WORLD_EVENT_SYSTEM`）、`src/server/ai/mock.ts`
- Test: `src/server/simulation/turn.test.ts`、`src/lib/engine/world-events.test.ts`、`src/server/simulation/prompts.test.ts`

**Interfaces:**
- Consumes：Task 9 の `premise.ts`、Task 11 の `tidyGoals`・`abilityRule`
- Produces：
  - `chooseWorldEventSeed(state, persona, actionEventId, rng, action?, options?: { category?: EventCategory })`（category があれば反応のタネにせず、そのカテゴリにする）
  - `ProposeEventsInput` に `abilityAvailable: boolean`（出来事の日について）

- [ ] **Step 1: Write the failing tests**（mock の AI と固定の乱数で `runTurn` を最後まで回す）
  - 丸2ターン出ていない状態（`turn: 2`, `premiseLastSeenTurn: 0`）で、能力を使わない選択肢を選ぶと、`worldEvent: "auto"` でも `proposeEvents` が呼ばれ、そのタネのカテゴリが `world_change`。採用されたら `premiseLastSeenTurn === 3`、習熟が +2（時間の戻りの分は別に計算して比べる）
  - 同じ状態で、mock の候補がすべて検証で落ちる（タネの外の人物を指す候補だけを返す AI を差し込む）と、出来事は無く、`premiseLastSeenTurn` は 0 のまま
  - `worldEvent: "never"` なら強制しない
  - ルール違反でない use_ability の行動（`feasible: true`）なら `premiseLastSeen*` を更新し、強制しない。ルール違反（`feasible: false`）なら更新せず、強制は止めない
  - `proposeChoices` に渡る `abilityRule` が、ターンの終わりの状態から `abilityChoiceRule` で決まる（同じ日に能力を使ったターンのあとは `"forbid"`）
  - `proposeChoices` が `goals: ["x"]` を返せば `currentGoals` が `["x"]`、`goals: []` なら前の目標のまま
  - 世界の出来事の指示：「abilityAvailable が false の world_change は、追加の発動ではなく、すでに起きた能力の余波を描く」が入り、ユーザー部分に `abilityAvailable` が入る
- [ ] **Step 2: Run** `npx vitest run src/server/simulation src/lib/engine/world-events.test.ts` → FAIL
- [ ] **Step 3: Implement（`runTurn`）**
  1. 行動のあと：`intent.kind === "use_ability" && !ruleViolation` なら `state = markPremiseSeen(state, start.turn + 1, start.currentDate)`。`applyAction` に `ruleViolation` を渡す
  2. `const premiseDue = isPremiseDue(start) && !seenThisTurn`。`trigger = mode === "always" || (mode === "auto" && (premiseDue || shouldTriggerWorldEvent(...)))`
  3. タネ：`chooseWorldEventSeed(state, persona, applied.eventId, rng, intent, premiseDue ? { category: "world_change" } : undefined)`
  4. `proposeEvents` に `abilityAvailable: abilityAvailableAt(atEvent, at)`
  5. 採用した出来事が `world_change` なら、効果を当てたあとに `markPremiseSeen(…, start.turn + 1, at)` と習熟 `+PREMISE_MASTERY_GAIN`（`applyEffects` の `change_stat` で丸める）
  6. 選択肢：`proposeChoices({ …, abilityRule: abilityChoiceRule(state) })`、返った `goals` を `tidyGoals` して1件以上なら `state.protagonist.currentGoals` を差し替える。`previousChoiceLabels` は `input.choices.slice(0, 4)`
  - `mock.ts` の `proposeEvents` は `world_change` のタネにも同じ形で候補を返す（今のままで足りるか確かめる）
- [ ] **Step 4: Run** → PASS。`npm test` 全体も通す
- [ ] **Step 5: Commit** `feat(turn): 能力が丸2ターン出なければ world_change を生成し、目標を毎ターン更新する`

### Task 14: 測定の経路を予算の記録で包む

**Files:**
- Create: `src/server/measure/script-meter.ts`
- Test: `src/server/measure/script-meter.test.ts`
- Modify: `scripts/try-turn.mts`、`scripts/try-turn-cases.mts`、`scripts/try-setup.mts`、`src/server/simulation/try-turn.test.ts`（ケースの一覧）、`docs/setup.md`

**Interfaces:**
- Produces：`scriptMeter(provider: LlmProvider | "mock", calls: number): { ledger: BudgetLedger; modelId: string; reserveYen: number } | null`（gemini・openai なら `BudgetLedger.open(DEFAULT_LEDGER_PATH, provider)` と、`estimateCallYen(modelId, structured.maxTokens) × calls`。それ以外は null）
- ケース `premise`：`baseState` を `turn: 2`・`premiseLastSeenTurn: 0` にし、能力を使わない選択肢を選び、`timeSkip: "day"`、`worldEvent: "auto"`（強制で world_change が生成される）。採用された出来事のカテゴリと本文を出す

- [ ] **Step 1: Write the failing tests**：`scriptMeter("mock", 6)` が null、`scriptMeter("openai", 6)` の `reserveYen` が1回分の6倍。try-turn のケースの一覧に `premise` があり、mock で回すと world_change の出来事が採用される
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement**：`try-turn.mts`・`try-setup.mts` の1回ごとの実行を、`scriptMeter` が null でなければ `metered` で包む（予算が足りなければ送らずに「予算の残りが足りない」と出して終える）。最後に予算の残りを出す。`docs/setup.md` の「`try:turn` は予算の記録を通らないので使わない」を「予算の記録を通る。課金したサービスでは回数を決めて使う」に直す
- [ ] **Step 4: Run** → PASS。mock で `npm run try:turn -- premise` と `npm run try:setup` が動く
- [ ] **Step 5: Commit** `chore(measure): try:turn・try:setup を予算の記録で包み、能力の出来事のケースを足す`

### Task 15: 実機と画面で確かめ、サーバーを入れ替える

- [ ] **Step 1:** `npm run typecheck`・`npm run lint`・`npm test` → すべて通る
- [ ] **Step 2: 実機（`AI_PROVIDER=openai`）**：`npm run try:setup` を1回（能力が短い名前か・最初の選択肢が4件で use_ability が無いか・推測の件数）、`npm run try:turn -- premise 2`（world_change が採用されたか・premise 以外の超常現象が無いか・選択肢4件と目標）。費用と予算の残りを記録する
- [ ] **Step 3: 本番のビルド**（`npm run build`）を `npm run start` で動かし、ブラウザで4〜5ターン遊ぶ：1のちらつきが消えた・4件の選択肢・目標が変わる・2ターン能力が出ないと出来事で出る・ルール違反の理由・木を大きく見る・背景。費用はリハーサル分として数える
- [ ] **Step 4:** 結果を人間に報告し、PR とサーバーの入れ替えの許可を取る（入れ替えは：古い `npm run start` を止める → `npm run build` → `npm run start`）
