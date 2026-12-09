# はじめての人の案内（チュートリアル）と迷いやすい所の修正 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 展示で初めて触る人が「このゲームが何か」「どう遊ぶか」を分かり、迷わず最初の物語にたどり着けるようにする（案内役の吹き出し・ターン画面のツアー・迷いやすい所 1/3/4/5 の修正）。

**Architecture:** 判定・順番・位置の計算は `src/lib/guide/` の純粋な関数にして Vitest で確かめる。画面の部品は `src/components/guide/`（`GuideNote`・`StepProgress`・`TourOverlay`）に置き、既存の画面には目印（`data-tour`）と小さな表示の変更だけを入れる。API・契約・サーバーには触れない。

**Tech Stack:** Next.js 16（App Router）・React 19・TypeScript・Tailwind CSS 4・shadcn/ui（`@base-ui/react`）・Vitest（`environment: "node"`、`src/**/*.test.ts` だけ）

**Spec:** [docs/superpowers/specs/2026-12-09-onboarding-tutorial-design.md](../specs/2026-12-09-onboarding-tutorial-design.md)

## Global Constraints

- 契約（`src/contracts/`）・API・`route.ts`・AIの出力・`src/server/` を変えない
- 新しいライブラリを入れない（吹き出し・強調表示は自分で作る）
- 画面の文言は日本語。`CONSENT_TEXT`・`PRIVACY_NOTICE` は変えない。新しい文言は `src/lib/copy.ts` に足す
- 色は `globals.css` の変数（`primary`・`accent`・`muted-foreground` など）だけを使う。部品に色コードを直接書かない
- `prefers-reduced-motion: reduce` なら動きを付けない（ツアーのスクロールは動きなしで行う）
- 保存は `src/lib/browser-storage.ts` の `localStore()`／`sessionStore()` を通す
- ツアーを見た印：`localStore()` のキー `wl.tutorial.turnTour`、値 `"seen"`
- `any` を使わない。既存のファイルの書き方に合わせ、関係ない整形をしない
- 各タスクでは、そのタスクに関係するテストと `npm run typecheck` を通し、画面を変えたタスクはその画面をブラウザで見る（`npm run dev`、URL に `?fake-api=all`）。`npm run lint`・`npm test` 全体と、PC・スマホの通しの確認は Task 7 でまとめて行う

## Review Focus

- ツアーの途中で画面の幅が変わる（スマホを横にする・PC の窓を狭める）→ 指すものと吹き出しを測り直し、PC 用とスマホ用の目印を切り替える（Task 1 の `resolveTourTarget`・`placeBubble` のテスト、Task 6 で resize を聞く）
- 指すものが画面に無い（例：分岐の木が出ていない幅・`MobileDock` が無い）→ その段を飛ばして次へ（Task 1 の `availableTourSteps` のテスト）
- 物語が画面より長く、吹き出しが上にも下にも入らない → 見えている部分を基準に画面の中に収める（Task 1 の `placeBubble` の "inside" のテスト）
- `localStorage` が使えない（プライベートモードで例外）→ ツアーは毎回出てもよいが、画面は落ちない（Task 1 の `hasSeenTour`／`markTourSeen` のテスト）
- ルール以外の誤り（タイトルが空・質問への答えの誤り）で「この世界で始める」を押す → 手直しの欄は開かず、その欄に誤りを出す（Task 4 の `hasRuleErrors` のテスト）
- 世界線の作成の結果が分からないまま「あなたのことを直す」を通り、同じ「もしも」を選び直す → 下書きを消さず、既存の「結果不明」の画面に戻る（二重に作らない。Task 2 の `keepsUnknownDraft` のテスト）
- 別のターンへ移ってブラウザの「戻る」で戻ったあとに「遊び方」を開く → 隠れている前のターン画面の目印を拾わず、今のターン画面の部品だけを指す（Task 6）

---

## File Structure

| ファイル | 役割 |
|---|---|
| Create `src/lib/guide/steps.ts` (+ `.test.ts`) | 4段階の定義と、段階ごとの状態（済み・今・まだ） |
| Create `src/lib/guide/tour.ts` (+ `.test.ts`) | ツアーの段・目印の選び方・見た印・吹き出しの位置の計算 |
| Modify `src/lib/copy.ts` | 案内の文言・数値の説明・札の説明・ツアーの文言 |
| Create `src/components/guide/guide-note.tsx` | 案内役＋吹き出し（閉じるボタン無し） |
| Create `src/components/guide/step-progress.tsx` | 4段階の表示と「もしも」の1行 |
| Create `src/components/guide/tour-overlay.tsx` | ターン画面のツアー（暗くする・指す・吹き出し） |
| Modify `src/components/screens/title-screen.tsx`, `premise-picker.tsx` | 「このゲームについて」・カードの案内・「あなたのことを直す」で `PREMISE_KEY` を消す |
| Modify `src/app/start/page.tsx`, `src/app/me/page.tsx`, `src/app/worlds/new/page.tsx` | 「STEP n」を `StepProgress`＋`GuideNote` にする |
| Modify `src/components/screens/me-screen.tsx` | 「合ってる」を枠線のボタンに |
| Modify `src/components/screens/world-setup-screen.tsx`, `src/lib/setup-draft.ts` (+ test) | ルールを読むだけで出し、手直しの欄を開く条件 |
| Modify `src/components/turn/choice-list.tsx`, `protagonist-panel.tsx`, `mobile-dock.tsx`, `src/components/screens/turn-screen.tsx` | 進める時間を上へ・説明の1行・目印・ツアーと「遊び方」 |

---

### Task 1: 案内の純粋な関数と文言

**Files:**
- Create: `src/lib/guide/steps.ts`, `src/lib/guide/steps.test.ts`
- Create: `src/lib/guide/tour.ts`, `src/lib/guide/tour.test.ts`
- Modify: `src/lib/copy.ts`

**Interfaces:**
- Produces（`steps.ts`）:
  - `type SetupStepId = "profile" | "understanding" | "rules" | "story"`
  - `const SETUP_STEPS: readonly { id: SetupStepId; label: string }[]` — 順に「あなたのこと」「AIの理解」「世界のルール」「物語」
  - `type StepState = "done" | "current" | "todo"`
  - `function stepStates(current: SetupStepId): Record<SetupStepId, StepState>`
- Produces（`tour.ts`）:
  - `type TourStepId = "story" | "time" | "choices" | "stats" | "tree"`
  - `type TourLayout = "desktop" | "mobile"`
  - `const TOUR_STEPS: readonly TourStepId[]` — `["story", "time", "choices", "stats", "tree"]`
  - `function resolveTourTarget(step: TourStepId, layout: TourLayout): string` — `data-tour` の値を返す。`stats`：desktop→`"stats-panel"`、mobile→`"stats-line"`。`tree`：desktop→`"tree-panel"`、mobile→`"tree-dock"`。ほかは段の名前そのまま（`"story"`・`"time"`・`"choices"`）
  - `function availableTourSteps(layout: TourLayout, exists: (target: string) => boolean): TourStepId[]`
  - `const TOUR_SEEN_KEY = "wl.tutorial.turnTour"`
  - `function hasSeenTour(getStore: () => KeyValueStore = localStore): boolean` / `function markTourSeen(getStore: () => KeyValueStore = localStore): void` — **器を取り出すところから**例外を握りつぶす（`window.localStorage` の取得自体が投げる場合があるため）。読めなければ `false`、書けなければ何もしない
  - `type Rect = { top: number; left: number; width: number; height: number }`
  - `function placeBubble(input: { target: Rect; viewport: { width: number; height: number }; bubble: { width: number; height: number }; margin: number }): { top: number; left: number; side: "below" | "above" | "inside" }`
- Produces（`copy.ts`）:
  - `GAME_ABOUT: readonly string[]`（「このゲームについて」の文。設計書 5.2 の3文）
  - `PREMISE_PICK_HINT = "↓ 気になる「もしも」を1つ選ぶと始まります"`
  - `GAME_DURATION = "ぜんぶで約5分"`
  - `STEP_GUIDES: Record<"profile" | "understanding" | "rules", string>`（設計書 5.3 の3つ）
  - `TIME_SKIP_QUESTION = "次の行動のあと、どれくらい先まで見る？"`
  - `CHOICE_INTRO = "行動を選ぶと、その結果と、その先の未来が描かれます"`
  - `CHOICE_KIND_HELP = "自分らしい＝あなたらしい行動　意外＝ふだんのあなたならしない行動"`
  - `STAT_HELP: Record<Stat, string>`（設計書 5.6 の4つ。§6.1 主人公の数値に合わせる）
  - `BRANCH_TREE_HELP = "前のターンを選ぶと、そこから別の未来をやり直せます"`
  - `TOUR_TEXT: Record<TourStepId, string>`（設計書 5.7 の表の5つ）
  - `TOUR_LABELS = { next: "次へ", skip: "とばす", done: "わかった", replay: "遊び方" }`
  - `RULES_EDIT_LABEL = "ルールを手直しする"`・`RULES_LOCK_HINT = "ルールは作成後に変更できません"`
  - `TourStepId` は `copy.ts` から `@/lib/guide/tour` を型だけ import する（`import type`）

- [ ] **Step 1: 失敗するテストを書く**

`steps.test.ts`:
```ts
it("今の段階より前は済み、後はまだ", () => {
  expect(stepStates("rules")).toEqual({ profile: "done", understanding: "done", rules: "current", story: "todo" });
  expect(stepStates("profile")).toEqual({ profile: "current", understanding: "todo", rules: "todo", story: "todo" });
});
it("段階は4つで、名前は設計書の順", () => {
  expect(SETUP_STEPS.map((s) => s.label)).toEqual(["あなたのこと", "AIの理解", "世界のルール", "物語"]);
});
```

`tour.test.ts`（`memoryStore` は `@/lib/browser-storage` から）:
```ts
it("数値と分岐の木は、PCとスマホで指すものが変わる", () => {
  expect(resolveTourTarget("stats", "desktop")).toBe("stats-panel");
  expect(resolveTourTarget("stats", "mobile")).toBe("stats-line");
  expect(resolveTourTarget("tree", "desktop")).toBe("tree-panel");
  expect(resolveTourTarget("tree", "mobile")).toBe("tree-dock");
  expect(resolveTourTarget("time", "mobile")).toBe("time");
});
it("指すものが無い段は飛ばす（順番は保つ）", () => {
  const exists = (t: string) => t !== "tree-dock";
  expect(availableTourSteps("mobile", exists)).toEqual(["story", "time", "choices", "stats"]);
});
it("見た印を保存して読める", () => {
  const store = memoryStore();
  expect(hasSeenTour(() => store)).toBe(false);
  markTourSeen(() => store);
  expect(store.get("wl.tutorial.turnTour")).toBe("seen");
  expect(hasSeenTour(() => store)).toBe(true);
});
it("器の読み書きが例外を投げても落ちない（見ていない扱い）", () => {
  const broken = { get: () => { throw new Error("x"); }, set: () => { throw new Error("x"); }, remove: () => {} };
  expect(hasSeenTour(() => broken)).toBe(false);
  expect(() => markTourSeen(() => broken)).not.toThrow();
});
it("器を取り出すこと自体が例外を投げても落ちない", () => {
  const throwing = (): KeyValueStore => { throw new Error("SecurityError"); };
  expect(hasSeenTour(throwing)).toBe(false);
  expect(() => markTourSeen(throwing)).not.toThrow();
});
const viewport = { width: 400, height: 800 };
const bubble = { width: 300, height: 120 };
it("下に入れば下に置く", () => {
  expect(placeBubble({ target: { top: 100, left: 20, width: 360, height: 200 }, viewport, bubble, margin: 12 }))
    .toEqual({ top: 312, left: 20, side: "below" });
});
it("下に入らず上に入れば上に置く", () => {
  expect(placeBubble({ target: { top: 600, left: 20, width: 360, height: 150 }, viewport, bubble, margin: 12 }))
    .toEqual({ top: 468, left: 20, side: "above" });
});
it("上にも下にも入らなければ、見えている部分の中で画面に収める", () => {
  const r = placeBubble({ target: { top: -500, left: 20, width: 360, height: 2000 }, viewport, bubble, margin: 12 });
  expect(r.side).toBe("inside");
  expect(r.top).toBeGreaterThanOrEqual(12);
  expect(r.top + bubble.height).toBeLessThanOrEqual(800 - 12);
});
it("左右は画面の中に収める", () => {
  expect(placeBubble({ target: { top: 100, left: 350, width: 40, height: 40 }, viewport, bubble, margin: 12 }).left).toBe(88);
});
it("TOUR_TEXT は全部の段にある", () => {
  for (const s of TOUR_STEPS) expect(TOUR_TEXT[s].length).toBeGreaterThan(0);
});
```

- [ ] **Step 2: テストを走らせて失敗を確かめる**

Run: `npx vitest run src/lib/guide`
Expected: FAIL（モジュールが無い）

- [ ] **Step 3: `steps.ts`・`tour.ts` を実装し、`copy.ts` に文言を足す**

`placeBubble` の手順（テストが決めない部分）：
1. 見えている部分 `visTop = max(target.top, 0)`、`visBottom = min(target.top + target.height, viewport.height)`
2. `visBottom + margin + bubble.height <= viewport.height - margin` なら below：`top = visBottom + margin`
3. そうでなく `visTop - margin - bubble.height >= margin` なら above：`top = visTop - margin - bubble.height`
4. どちらでもなければ inside：`top = clamp(visBottom - margin - bubble.height, margin, viewport.height - margin - bubble.height)`
5. `left = clamp(target.left, margin, viewport.width - margin - bubble.width)`

- [ ] **Step 4: テストを走らせて通ることを確かめる**

Run: `npx vitest run src/lib/guide`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/lib/guide src/lib/copy.ts
git commit -m "feat(guide): 案内の段階・ツアーの順番と位置の計算・文言を足す"
```

---

### Task 2: 案内役の吹き出しと、タイトルの「このゲームについて」

**Files:**
- Create: `src/components/guide/guide-note.tsx`
- Modify: `src/components/screens/title-screen.tsx`, `src/components/screens/premise-picker.tsx`
- Modify: `src/lib/setup-draft.ts`, `src/lib/setup-draft.test.ts`, `src/components/screens/world-setup-screen.tsx`（`choosePremise`）

**Interfaces:**
- Consumes: `GAME_ABOUT`・`GAME_DURATION`・`PREMISE_PICK_HINT`・`SETUP_STEPS`（Task 1）、既存の `matchesDraft`・`SetupDraft`・`DraftOwner`（`setup-draft.ts`）
- Produces: `function keepsUnknownDraft(stored: SetupDraft | null, chosen: string, owner: DraftOwner): boolean`（`setup-draft.ts`）— 保存された下書きが、同じ人物像・作成元・「もしも」（`matchesDraft`）で、かつ `createSentAt` があれば真
- Produces: `function GuideNote({ children, className }: { children: ReactNode; className?: string }): JSX.Element` — 左に `PixelPerson`（`PROTAGONIST_SPRITE_ID`、`scale={2}`）、右に吹き出し（`bg-card`・`border-border`、左向きの小さなしっぽ）。本文の文字（`font-dot` を付けない）

- [ ] **Step 1: 失敗するテストを書く**（`setup-draft.test.ts` に足す。下書きは既存のテストの作り方に合わせる）

```ts
describe("keepsUnknownDraft", () => {
  const owner = { personaId: "p-1", source: "fake" as const };
  it("同じ人物像・作成元・もしもで、作成の結果が不明なら残す", () => {
    expect(keepsUnknownDraft(markCreateSent(draftOf("もしもA", owner), new Date()), "もしもA", owner)).toBe(true);
  });
  it("作成を送っていない下書き・別のもしも・別の人物像・別の作成元なら残さない", () => {
    expect(keepsUnknownDraft(draftOf("もしもA", owner), "もしもA", owner)).toBe(false);
    const sent = markCreateSent(draftOf("もしもA", owner), new Date());
    expect(keepsUnknownDraft(sent, "もしもB", owner)).toBe(false);
    expect(keepsUnknownDraft(sent, "もしもA", { ...owner, personaId: "p-2" })).toBe(false);
    expect(keepsUnknownDraft(sent, "もしもA", { ...owner, source: "real" })).toBe(false);
    expect(keepsUnknownDraft(null, "もしもA", owner)).toBe(false);
  });
});
```
（`draftOf(premise, owner)` は `draftFromProposal` で作るテスト用の小さな関数。既存のテストに同じものがあれば使う）

Run: `npx vitest run src/lib/setup-draft.test.ts`
Expected: FAIL（`keepsUnknownDraft` が無い）

- [ ] **Step 2: `keepsUnknownDraft` を実装し、`choosePremise` で使う**

`world-setup-screen.tsx` の `choosePremise(chosen)`：`persona` と `currentSource()` があり、`keepsUnknownDraft(readJson(sessionStore(), SETUP_DRAFT_KEY, SetupDraftSchema), chosen, { personaId: persona.id, source })` が真なら、`PREMISE_KEY` だけを保存して下書きは消さず、`load(life.current?.signal ?? new AbortController().signal)` を呼ぶ（既存の「結果不明」の確かめに戻る）。それ以外は今までどおり。

Run: `npx vitest run src/lib/setup-draft.test.ts`
Expected: PASS

- [ ] **Step 3: `GuideNote` を作る**

- [ ] **Step 4: タイトルに「このゲームについて」を足す**

タイトル絵と「おかえりなさい」の間に `GuideNote` を置く。中身：見出し「このゲームについて」（`font-dot`）・`GAME_ABOUT` の3文・流れ「もしもを選ぶ → ① あなたのこと → ② AIの理解 → ③ 世界のルール → ④ 物語」（段階名は `SETUP_STEPS` から作る）・右寄せで `GAME_DURATION`。人物像がある人にも出す。

- [ ] **Step 5: カードの案内を足す**

`PremisePicker` に `hint?: string` を足し、見出しの下に小さく出す。タイトルからは `hint={PREMISE_PICK_HINT}` を渡す（`/worlds/new` の中の `PremisePicker` には渡さない）。

- [ ] **Step 6: 「あなたのことを直す」で前の「もしも」を消す**

`title-screen.tsx` の「あなたのことを直す」の `onClick` で、`router.push("/start")` の前に `sessionStore().remove(PREMISE_KEY)` を呼ぶ。（設計書の受け入れ条件「あなたのことを直すからは、前のもしもを出さない」。この流れで `/worlds/new` に着いた人は、もしもを選ぶ画面から始まる。）「続きから（世界線の一覧）」の行き先は変えない。

- [ ] **Step 7: 確かめる**

Run: `npx vitest run src/lib/setup-draft.test.ts src/lib/guide && npm run typecheck`
Expected: すべて通る

ブラウザ（`?fake-api=all`）：タイトルに「このゲームについて」とカードの案内が出る／カードを押すと今までどおり始まる。

- [ ] **Step 8: Commit**

```bash
git add src/components/guide/guide-note.tsx src/components/screens/title-screen.tsx src/components/screens/premise-picker.tsx src/lib/setup-draft.ts src/lib/setup-draft.test.ts src/components/screens/world-setup-screen.tsx
git commit -m "feat(guide): タイトルに「このゲームについて」とカードの案内を足す"
```

---

### Task 3: 進み具合の表示と、各画面のひとこと（迷いやすい所 3）

**Files:**
- Create: `src/components/guide/step-progress.tsx`
- Modify: `src/app/start/page.tsx`, `src/app/me/page.tsx`, `src/app/worlds/new/page.tsx`

**Interfaces:**
- Consumes: `SETUP_STEPS`・`stepStates`・`SetupStepId`（Task 1）、`STEP_GUIDES`（Task 1）、`GuideNote`（Task 2）、`PREMISE_KEY`（`src/lib/persona-form.ts`）
- Produces: `function StepProgress({ current, showPremise }: { current: SetupStepId; showPremise: boolean }): JSX.Element`（`"use client"`）

- [ ] **Step 1: `StepProgress` を作る**

4つの段階を丸つき番号と名前で横に並べ、線でつなぐ。状態の色：`current`＝`text-accent`（下に線）、`done`＝`text-primary`、`todo`＝`text-muted-foreground`。`showPremise` が真なら、マウント後に `sessionStore().get(PREMISE_KEY)` を読み、値があれば下に「もしも：{値}」を1行（サーバー描画とずれないよう `useEffect` で読む）。スマホ幅（`sm` 未満）では今の段階以外の名前を省いてよい。

- [ ] **Step 2: 3つのページの「STEP n」を置き換える**

- `/start`：`<StepProgress current="profile" showPremise />`、見出し「あなたのこと」の下の説明文を `GuideNote`（`STEP_GUIDES.profile`）に置き換える
- `/me`：`<StepProgress current="understanding" showPremise />`、`GuideNote`（`STEP_GUIDES.understanding`）
- `/worlds/new`：`<StepProgress current="rules" showPremise={false} />`（「もしも」は画面の中の枠に出ているので重ねない）、`GuideNote`（`STEP_GUIDES.rules`）

- [ ] **Step 3: 確かめる**

Run: `npm run typecheck`
Expected: 通る

ブラウザ：カードを選んで STEP 1・2 に「もしも」が出る／人物像がある状態でカードを選ぶと `/worlds/new` で ①② が済み・③ が今／タイトルの「あなたのことを直す」から来ると「もしも」が出ない。

- [ ] **Step 4: Commit**

```bash
git add src/components/guide/step-progress.tsx src/app/start/page.tsx src/app/me/page.tsx src/app/worlds/new/page.tsx
git commit -m "feat(guide): 進み具合の表示と各画面の案内を足す"
```

---

### Task 4: 「合ってる」のボタンと、世界のルールの読むだけ表示（迷いやすい所 4・5）

**Files:**
- Modify: `src/components/screens/me-screen.tsx:237-248`
- Modify: `src/lib/setup-draft.ts`, `src/lib/setup-draft.test.ts`
- Modify: `src/components/screens/world-setup-screen.tsx`

**Interfaces:**
- Consumes: `RULES_EDIT_LABEL`・`RULES_LOCK_HINT`（Task 1）、既存の `validateDraft(d: SetupDraft): Record<string, string>`
- Produces: `function hasRuleErrors(errors: Record<string, string>): boolean`（`setup-draft.ts`）— キーが `"rules"` か `"rules."` で始まるものがあれば真

- [ ] **Step 1: 失敗するテストを書く**（`setup-draft.test.ts` に足す）

```ts
describe("hasRuleErrors", () => {
  it("ルールの誤りがあれば真", () => {
    expect(hasRuleErrors({ "rules.1": "1〜200字で書いてください" })).toBe(true);
    expect(hasRuleErrors({ rules: "ルールを1つ以上書いてください" })).toBe(true);
  });
  it("タイトルや答えだけの誤りなら偽", () => {
    expect(hasRuleErrors({ title: "x", "answers.q1": "y" })).toBe(false);
    expect(hasRuleErrors({})).toBe(false);
  });
});
```

- [ ] **Step 2: 失敗を確かめる**

Run: `npx vitest run src/lib/setup-draft.test.ts`
Expected: FAIL（`hasRuleErrors` が無い）

- [ ] **Step 3: `hasRuleErrors` を実装する**

- [ ] **Step 4: 通ることを確かめる**

Run: `npx vitest run src/lib/setup-draft.test.ts`
Expected: PASS

- [ ] **Step 5: 「合ってる」を枠線のボタンにする**

`me-screen.tsx` の未確認の項目の3つのボタン（「合ってる」「違う」「直す」）を、すべて `variant="outline"`・`size="sm"`・`font-dot` の同じ見た目にそろえる（「合ってる」だけを塗らない、「直す」も `ghost` にしない）。確かめたあとの表示は変えない。

- [ ] **Step 6: ルールを読むだけで出す**

`world-setup-screen.tsx` に `const [editingRules, setEditingRules] = useState(false)` を足す。
- `editingRules` が偽：番号つきの読むだけの一覧（`RulesPanel` と同じ見た目でよい）と、`RULES_EDIT_LABEL` の枠線ボタン（押すと `setEditingRules(true)`）。`Section` の `hint` は出さない
- `editingRules` が真：今の入力欄（書き換え・消す・追加）。`Section` の `hint` に `RULES_LOCK_HINT`
- 「この世界で始める」で `validateDraft` の結果が `hasRuleErrors` なら `setEditingRules(true)`。ルール以外の誤りだけなら開かない（その欄の `FieldError` に出る）

- [ ] **Step 7: 確かめる**

Run: `npx vitest run src/lib/setup-draft.test.ts && npm run typecheck`
Expected: 通る

ブラウザ：`/me` で未確認の項目の3つのボタンが同じ見た目で、どれも選択済みに見えない／`/worlds/new` でルールが読むだけで出て、手直しせずに始められる／「手直しする」で入力欄になる／ルールを空にして始めようとすると誤りが出る／空のルールが残った下書きを読み直して（ページを再読み込み）から始めると、手直しの欄が自動で開く／タイトルだけ空にして始めると、手直しの欄は開かずタイトルに誤りが出る。

- [ ] **Step 8: Commit**

```bash
git add src/components/screens/me-screen.tsx src/lib/setup-draft.ts src/lib/setup-draft.test.ts src/components/screens/world-setup-screen.tsx
git commit -m "fix(screens): 「合ってる」を選択済みに見せず、世界のルールは読むだけで出す"
```

---

### Task 5: ターン画面の並びと説明・ツアーの目印（迷いやすい所 1）

**Files:**
- Modify: `src/components/turn/choice-list.tsx`
- Modify: `src/components/turn/protagonist-panel.tsx`
- Modify: `src/components/turn/mobile-dock.tsx`
- Modify: `src/components/screens/turn-screen.tsx`

**Interfaces:**
- Consumes: `TIME_SKIP_QUESTION`・`CHOICE_INTRO`・`CHOICE_KIND_HELP`・`STAT_HELP`・`BRANCH_TREE_HELP`（Task 1）。目印の値は Task 1 の `resolveTourTarget` が返すもの
- Produces（Task 6 が使う目印。`data-tour` 属性）:
  - `"story"`：場面の絵・TURN の行・物語の本文を包む要素。`tabIndex={-1}`（ツアーの終わりにフォーカスを戻す先）
  - `"time"`：「進める時間」の塊
  - `"choices"`：選択肢と「自分で行動を書く」の塊
  - `"stats-panel"`：PC の左の主人公の欄（`aside`）
  - `"stats-line"`：スマホの `StatLine` を包む `md:hidden` の要素
  - `"tree-panel"`：PC の右の欄の「分岐の木」の塊
  - `"tree-dock"`：`MobileDock` の「分岐」ボタン
  - `MobileDock` の `DockTab` に `tourId?: string` を足し、ボタンに `data-tour={t.tourId}` を付ける

- [ ] **Step 1: `ChoiceList` の並びを変える**

上から：`TIME_SKIP_QUESTION` と時間のチップ（`data-tour="time"`）→ `CHOICE_INTRO`（小さく）→ 選択肢と「自分で行動を書く」（`data-tour="choices"`）→ `CHOICE_KIND_HELP`（`text-xs text-muted-foreground`）。「大きな決断」の囲み・自由入力の欄の動きは変えない。

- [ ] **Step 2: 数値の説明を足す**

`StatBars` の各行の下に `STAT_HELP[key]` を小さく（`text-[11px] text-muted-foreground`）出す。`ProtagonistPanel` は PC の左の欄とスマホの「主人公」タブの両方で使われるので、両方に出る。`StatLine`（スマホの一行）には足さない。

- [ ] **Step 3: 分岐の木の説明と目印を付ける**

`turn-screen.tsx`：右の欄の「分岐の木」の見出しの下に `BRANCH_TREE_HELP`、その塊に `data-tour="tree-panel"`。`MobileDock` の「分岐」タブの中身の先頭にも `BRANCH_TREE_HELP` を出し、`tourId: "tree-dock"` を渡す。`"story"`・`"stats-panel"`・`"stats-line"` の目印も付ける。

- [ ] **Step 4: 確かめる**

Run: `npm run typecheck`
Expected: 通る

ブラウザ：「進める時間」が選択肢の上に問いの形で出る／札の説明・数値の説明・分岐の木の説明が出る／選択肢を押すと今までどおり進み、選んだ時間で進む。

- [ ] **Step 5: Commit**

```bash
git add src/components/turn src/components/screens/turn-screen.tsx
git commit -m "fix(turn): 進める時間を選択肢の上に移し、札・数値・分岐の木の説明を足す"
```

---

### Task 6: ターン画面のツアーと「遊び方」

**Files:**
- Create: `src/components/guide/tour-overlay.tsx`
- Modify: `src/components/screens/turn-screen.tsx`

**Interfaces:**
- Consumes: `TOUR_STEPS`・`availableTourSteps`・`resolveTourTarget`・`placeBubble`・`hasSeenTour`・`markTourSeen`・`TourLayout`（Task 1）、`TOUR_TEXT`・`TOUR_LABELS`（Task 1）、Task 5 の目印、`localStore()`
- Produces: `function TourOverlay({ root, onClose }: { root: HTMLElement; onClose: () => void }): JSX.Element`（`"use client"`、`createPortal` で `document.body` に出す）。`root` は今のターン画面の外側の要素

- [ ] **Step 1: `TourOverlay` を作る**

決まり（設計書 5.7 と受け入れ条件）：
- 幅は `window.matchMedia("(min-width: 768px)")` で `desktop`／`mobile`。変わったら段を選び直す
- 目印は **`root` の中だけ**で、**表示されているもの**を探す：`findTarget(t) = [...root.querySelectorAll(\`[data-tour="${t}"]\`)].find((el) => el.getClientRects().length > 0) ?? null`（Next.js は離れたページの DOM を隠して残すので、`document` 全体から探さない）
- 段は `availableTourSteps(layout, (t) => findTarget(t) !== null)`。0段なら何も出さずに `onClose`
- 段が変わるたびに目印の要素を `scrollIntoView({ block: "center", behavior: 動きを減らす設定なら "instant"、それ以外は "smooth" })` し、スクロールが落ち着いてから（`scrollend`、無ければ 300ms）`getBoundingClientRect()` を測る。`resize`・`scroll` で測り直す
- 全面を覆う透明な層が押下を受け、押すと次へ。指す部分は `box-shadow: 0 0 0 9999px` で周りを暗くした枠で示し、`pointer-events: none`（押しても背後に届かず、全面の層が受けて次へ）
- 吹き出し：`role="dialog"`・`aria-modal="true"`・`aria-live="polite"`。文言は `TOUR_TEXT[step]`、ボタンは「とばす」と「次へ」（最後の段は `TOUR_LABELS.done`「わかった」）。吹き出しの中の押下は全面の層に伝えない。位置は `placeBubble(..., margin: 12)`
- フォーカスは吹き出しの中だけを回る（開いたら「次へ」に、Tab／Shift+Tab は吹き出しのボタンの間で回す）
- Esc は「とばす」と同じ
- 最後まで見た・とばした・Esc のどれでも `markTourSeen()` してから `onClose`（保存できなくても閉じられる）
- 動きを減らす設定なら吹き出しの出入りに動きを付けない

- [ ] **Step 2: ターン画面につなぐ**

`turn-screen.tsx`：
- `const [touring, setTouring] = useState(false)`、ページの外側の `div` に `ref`（`rootRef`）。`TourOverlay` には `root={rootRef.current}` を渡す（`touring && rootRef.current` のときだけ出す）
- `closeIntro` の中で、`hasSeenTour()` が偽なら `setTouring(true)`
- ツアー中は、ページの外側の `div` に `inert` を付ける（Tab でも背後に移れない。ポータルの吹き出しには効かない）
- `onClose`：`setTouring(false)` と「フォーカスを戻す」印を立てる。`touring` が偽になって `inert` が外れたあとの `useEffect` で、`rootRef.current` の中の `[data-tour="story"]` に `focus()`（`inert` の付いた要素にはフォーカスできないため、外れる前に呼ばない）
- 「遊び方」ボタン（`TOUR_LABELS.replay`、`variant="outline"`・`size="sm"`）を TURN の行の右に置き、押すと見た印に関係なく `setTouring(true)`。`showIntro` の間は出さない

- [ ] **Step 3: 確かめる**

Run: `npx vitest run src/lib/guide && npm run typecheck`
Expected: 通る

ブラウザ（`?fake-api=all`。先に開発者ツールで `localStorage.removeItem("wl.tutorial.turnTour")`）、PC 1280×800 とスマホ 375×812 の両方で：
- 新しい世界線の「物語を始める」のあとにツアーが始まり、物語 → 進める時間 → 選択肢 → 数値 → 分岐の木 の順に指す（スマホは数値の一行と下の「分岐」ボタン）
- 吹き出しが指すものとずれず、画面の外に出ない（長い物語の段も）
- 暗い所・明るい所のどちらを押しても次へ進み、背後の選択肢は押せない（ターンが進まない）
- Tab で背後に移れない。Esc で閉じ、次に新しい世界線を作ってもツアーは出ない
- 「遊び方」で見直せる。終わるとフォーカスが物語の先頭に戻る
- 1ターン進めて、分岐の木で前のターンへ移り、ブラウザの「戻る」で戻ってから「遊び方」を開く → 今の画面の部品を指す（隠れている画面の部品を指さない）
- 開発者ツールで `localStorage` を使えなくしても（例：`Object.defineProperty(window, "localStorage", { get() { throw new Error("x"); } })`）、ツアーを最後まで見て閉じられる
- 動きを減らす設定（開発者ツールの「prefers-reduced-motion: reduce」）で、スクロールは起きるが動きは付かない
- ツアー中に画面の幅を変えると、指すものが切り替わり、吹き出しが付いてくる

- [ ] **Step 4: Commit**

```bash
git add src/components/guide/tour-overlay.tsx src/components/screens/turn-screen.tsx
git commit -m "feat(guide): ターン画面のツアーと「遊び方」を足す"
```

---

### Task 7: 全体の確かめと文書

**Files:**
- Modify: `docs/tasks.md`（画面の表の下に、このチュートリアルの行を足す：「`H-14` はじめての人の案内と迷いやすい所の修正（設計書 2026-12-09）｜完了」）

- [ ] **Step 1: 初めての人として通す**

`localStorage`・`sessionStorage` を消し、`?fake-api=all` でタイトル → 最初のターンまでを PC（1280×800）とスマホ（375×812）で通す。設計書 7章の「ブラウザで確かめる」をすべて見る。

次を記録し、PR の説明に書く：
- 押した回数（タイトルのカードから最初のターンの物語が出るまで。ツアーの「次へ」は別に数える）。今の main と比べて増えていない
- かかった時間（同じ区間）。**固定データでの時間**（読む・選ぶ・入力する時間）と、**展示でのAIの待ち時間**（人物像の推測・ルールの提案・世界線の作成。固定データでは測れないので、`npm run try:setup` の実測を別に書く）を分けて書き、合わせて 3〜5分に収まるかを見る

- [ ] **Step 2: 完了の条件**

Run: `npm run typecheck && npm run lint && npm test`
Expected: すべて通る

- [ ] **Step 3: Commit**

```bash
git add docs/tasks.md
git commit -m "docs: はじめての人の案内（H-14）を分担表に足す"
```
