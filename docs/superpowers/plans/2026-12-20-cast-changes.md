# 登場人物の顔ぶれの変化 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 描写のあとに顔ぶれの変化（加入・退場）をAIに引用つきで答えさせ、プログラムが照合して状態に当てはめる。

**Architecture:**
- 照合と当てはめは `src/lib/engine/cast.ts`（純粋なTS）。
- AIの出力の形は `src/contracts/ai.ts` の `CastChangeOutput`。呼ぶときは、退場のIDを候補に絞ったスキーマを使う。
- ターン（`turn.ts`）で、描写と選択肢のあいだに呼ぶ。

**Tech Stack:** TypeScript / zod / Vitest

**Spec:** `docs/superpowers/specs/2026-12-20-cast-changes-design.md`

## Global Constraints
- 公開APIの契約・初期の世界・世界の出来事の生成は変えない。
- 加入の上限 `MAX_CHARACTERS_TO_ADD = 8`（今の人数が8以上なら加えない）。
- 引用（`evidence`）は60字まで。`joined` は2人まで。
- 登録した人（`registeredPersonId !== null`）は退場させない。
- 判定の失敗を「変化なし」に置き換えない。
- コメント・文言は日本語。`any` を使わない。

## Review Focus
- 本文には名前が出るが、噂だけの人は加わらない（AIの判断。プロンプトと実機で確かめる）。
- 主人公のいない場面にだけ出た人は加わらない（`unknownToProtagonist` を渡す）。
- 保留中の決断の関係者は退場しない。
- 初期で9人以上いても、加入をしないだけで壊れない。
- 退場した人と同じ名前の人が、また会えば戻れる。

---

### Task 1: 契約と照合（`src/contracts/ai.ts`・`src/lib/engine/cast.ts`）
**Interfaces（Produces）:**
- `CastChangeOutput`（contracts/ai.ts）
- `buildCastChangeSchema(leavableIds: string[])`
- `leavableCharacterIds(state: WorldState, protectedIds: string[]): string[]`
- `applyCastChanges(state, output, { narrative, worldEventText, turn, protectedIds }): WorldState`
- `MAX_CHARACTERS_TO_ADD`

- [ ] `cast.test.ts` を書く。確かめること：
  - 加入：
    - 引用が本文に無いと加えない
    - 引用に名前が無いと加えない
    - 同じ名前は加えない
    - 8人以上なら加えない（9人でも壊れない）
    - 初期値（ID `n-t<turn>-<k>`、信頼 `initialTrust(null)`、`registeredPersonId: null`、事実と記憶は空）
    - ID が重ならない
  - 退場：
    - 引用が本文にも出来事の文にも無いと外さない
    - 登録した人と `protectedIds` の人は外さない
    - 外した人の `bonds` が消える
    - 退場で空いた枠に加入が入る
    - 退場した人と同じ名前の人が戻れる
  - スキーマ：
    - `left` のIDが候補だけになる（候補が無ければ `left` は空だけ）
    - `leavableCharacterIds` が、AIの人物から `protectedIds` を除く
- [ ] 失敗を確かめる → 実装 → 通す → コミット

### Task 2: 指示（`src/server/simulation/prompts.ts`）
**Produces:** `buildCastChangePrompt({ state, narrative, worldEvent, unknownToProtagonist, leavableIds }): Prompt`
- [ ] `prompts.test.ts` に足す：
  - 指示に、加入の条件（会った人だけ・噂や主人公のいない場面は入れない・呼び名・引用）と、退場の条件（戻らない退場だけ・その場を離れただけは入れない）が入る
  - user に `leavableCharacters` が候補だけで入る
  - `unknownToProtagonist` が渡る
  - 指示文が状態によらず同じ
  - 描写の指示に初対面の例外が入る
- [ ] 失敗を確かめる → 実装 → 通す → コミット

### Task 3: AIの口（`port.ts`・`llm.ts`・`mock.ts`）
**Produces:** `WorldLineAi.detectCastChanges(input: DetectCastChangesInput): Promise<CastChangeOutput>`。入力は `state, narrative, worldEvent, unknownToProtagonist, leavableIds, signal`。
- [ ] `mock.test.ts`：出力が `buildCastChangeSchema` を通り、変化なしであること
- [ ] 失敗を確かめる → 実装（`llm.ts` は `gateway.generateStructured(buildCastChangePrompt(...), buildCastChangeSchema(leavableIds), { signal })` → `CastChangeOutput.parse`）→ 通す → コミット

### Task 4: ターンに組み込む（`src/server/simulation/turn.ts`）
- [ ] `turn.test.ts` に足す：
  - 描写のあと、選択肢の前に `signal` つきで呼ばれる
  - 加わった人物が、選択肢に渡す状態と結果の状態に入る
  - 保留中の決断の関係者が `leavableIds` に入らない
  - 判定が `AiError` を投げたらターンも失敗する
- [ ] 失敗を確かめる → 実装 → 通す → コミット

### Task 5: 仕上げ
- [ ] `npm run openapi`・`npm run typecheck`・`npm run lint`・`npm test`
- [ ] 実機のLLM（scratch のスクリプト）：
  - 行動で会った人が加わる
  - 主人公のいない場面・噂の人は加わらない
  - 転校で外れる
  - 判定の時間と、描写の終わりから選択肢までの時間を測る
- [ ] 画面（実機の設定）：一覧に新しい人が出て、次の選択肢の相手になる
