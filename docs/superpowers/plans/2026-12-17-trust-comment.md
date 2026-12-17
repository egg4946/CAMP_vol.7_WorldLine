# 登場人物の信頼の説明とひとこと Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ターン画面の登場人物の欄に「信頼」の説明を1行出し、人物にカーソルを合わせる／タップすると、その人のひとこと（信頼の段階の決まり文句＋関係の最近の変化）を吹き出しで出す。

**Architecture:** ひとことの文は純粋関数 `trustCommentOf`（`src/lib/turn/trust-comment.ts`）がプログラムだけで決める。文面は `src/lib/copy.ts` に置く。`CharactersPanel` は開いている人物のIDを状態に持ち、吹き出しを出す。契約・API・AIは変えない。

**Tech Stack:** Next.js 16 / React / TypeScript / Tailwind CSS 4 / Vitest

**Spec:** `docs/superpowers/specs/2026-12-17-trust-comment-design.md`

## Global Constraints

- 契約（`src/contracts/`）・API・AIの出力を変えない。AIの呼び出しを増やさない
- 人物の目的・記憶・知っている事実を使わない（公開用の状態にある `trust`・`relationship.recentChanges` だけを使う）
- 信頼の説明：「信頼：この人があなたをどれだけ信じているか。この人への行動が成功しやすくなる」
- 信用（`STAT_HELP.reputation`）：「周りからの評価。人に頼む・説得する行動に効く」
- 段階：0〜19・20〜39・40〜59・60〜79・80〜100。段階ごとに2〜3通り、人物のIDから決まった1つ
- 文面で主人公は「あなた」。「主人公」と書かない
- UIの文言・コメントは日本語

## Review Focus

- 段階の境目（19/20・79/80）と端（0・100）で、期待どおりの段階の文になる → Task 1 のテスト
- `recentChanges` が空・最後が空白だけ → 「最近」を出さない → Task 1 のテスト
- 同じ人物は何度呼んでも同じ文（再描画のたびに文が変わらない） → Task 1 のテスト
- スマホ（タップ）：別の人をタップすると前の吹き出しは閉じ、同じ人をもう一度タップすると閉じる → Task 2 のブラウザ確認
- 長い「最近」の文が375px幅で枠からはみ出さない → Task 2 のブラウザ確認

---

### Task 1: ひとことを決める純粋関数と文面

**Files:**
- Create: `src/lib/turn/trust-comment.ts`
- Test: `src/lib/turn/trust-comment.test.ts`
- Modify: `src/lib/copy.ts`（`TRUST_HELP`・`TRUST_COMMENTS` を追加、`STAT_HELP.reputation` を変更）

**Interfaces:**
- Produces:
  - `copy.ts`：`export const TRUST_HELP: string`、`export const TRUST_COMMENTS: readonly (readonly string[])[]`（5段階×2〜3通り。添字0が0〜19）
  - `trust-comment.ts`：`export function trustBand(trust: number): 0 | 1 | 2 | 3 | 4`、`export function trustCommentOf(character: { id: string; trust: number; relationship: { recentChanges: string[] } }): { line: string; recent: string | null }`

- [ ] **Step 1: 失敗するテストを書く**（`trust-comment.test.ts`）
  - `trustBand`：`0→0, 19→0, 20→1, 39→1, 40→2, 59→2, 60→3, 79→3, 80→4, 100→4`
  - `trustCommentOf` の `line` は `TRUST_COMMENTS[trustBand(trust)]` のどれか（trust 10・90 で確かめる）
  - 同じ `id`・`trust` なら2回呼んでも同じ `line`
  - 段階内の通りが複数あるとき、IDを変えれば別の通りになる例がある（`"a"`〜`"z"` のIDで集めて2種類以上）
  - `recent`：`recentChanges` が `[]` → `null`、`["前", "  "]` → `null`（最後が空白だけ）、`["前", "後"]` → `"後"`（最後を使う・前後の空白は取る）
  - どの文面にも「主人公」を含まない（`TRUST_COMMENTS.flat()` を検査）

- [ ] **Step 2: 失敗を確かめる**
  Run: `npx vitest run src/lib/turn/trust-comment.test.ts` → FAIL（モジュールが無い）

- [ ] **Step 3: 実装する**
  `copy.ts` に文面を足し、`STAT_HELP.reputation` を変える。`trust-comment.ts` の通りの選び方は、IDの文字コードの和を通りの数で割った余り（決まった1つになればよい）。

- [ ] **Step 4: 通ることを確かめる**
  Run: `npx vitest run src/lib/turn/trust-comment.test.ts` → PASS

- [ ] **Step 5: コミット**
  `git commit -m "feat(ui): 信頼の段階からひとことを決める" -- src/lib/turn/trust-comment.ts src/lib/turn/trust-comment.test.ts src/lib/copy.ts`

### Task 2: 登場人物の欄に説明と吹き出しを出す

**Files:**
- Modify: `src/components/turn/characters-panel.tsx`

**Interfaces:**
- Consumes: `TRUST_HELP`・`trustCommentOf`（Task 1）

- [ ] **Step 1: 説明の1行**：人物が1人以上いるとき、一覧の上に `TRUST_HELP` を `text-[11px] text-muted-foreground`（主人公の数値の説明と同じ見た目）で出す

- [ ] **Step 2: 吹き出し**：`CharactersPanel` に `"use client"` と `const [openId, setOpenId] = useState<string | null>(null)`。
  - 人物の行を `<button type="button">` で包み、`onMouseEnter`→開く、`onMouseLeave`→閉じる、`onFocus`/`onBlur` も同じ、`onClick`→同じ人なら閉じる・別の人なら開く。`aria-expanded` を付ける
  - 開いているとき、行の下に吹き出し：「「{line}」」と、`recent` があれば「最近：{recent}」。`wrap-anywhere` で折り返す（行の中に出し、絶対配置にしない＝狭い幅でもはみ出さない）

- [ ] **Step 3: 完了の条件**
  Run: `npm run typecheck` / `npm run lint` / `npm test` → すべて通る

- [ ] **Step 4: ブラウザで確かめる**（`?fake-api=all` の固定データ）
  - PC幅：カーソルで吹き出しが出て、外すと消える。説明の1行が出る
  - 375px幅：タップで開く、別の人のタップで切り替わる、同じ人のタップで閉じる。長い文がはみ出さない

- [ ] **Step 5: コミット**
  `git commit -m "feat(ui): 登場人物の欄に信頼の説明とひとことの吹き出しを出す" -- src/components/turn/characters-panel.tsx`
