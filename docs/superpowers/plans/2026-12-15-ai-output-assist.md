# AI出力の機械的なミスをプログラムで整える 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 9Bの出力の機械的なミス（新しいIDの衝突・集合の重複・選択肢の「（talk）」・出来事の文へのUUIDの混入）を、プログラムで整える／その候補だけ落とす。

**Architecture:** 整形は `src/lib/engine/tidy.ts` の純粋な関数2つ（出来事の候補用・選択肢の文言用）。出来事の整形は本番（`runTurn`）と `try:simulation` の両方で、検証の直前に呼ぶ。UUIDの混入は `validateCandidate` の新しい検証コードにして、今の「落ちた候補は使わない／全部落ちたら出来事なし」の流れに乗せる。

**Tech Stack:** TypeScript / zod / Vitest

**Spec:** `docs/superpowers/specs/2026-12-15-ai-output-assist-design.md`

## Global Constraints

- 既存IDを指す参照（`reveal_fact.factId`・`resolve_thread.threadId`・`causeEventIds`・`requiredKnowledge`・`relatedPersonaFactIds`・人物ID）は書き換えない。付け替えるのは出来事のID・`add_fact` の `fact.id`・`open_thread` の `thread.id` だけ
- 知らない事実を知っていた扱いにしない（`KNOWLEDGE_NOT_ESTABLISHED` を整形で通さない）
- 任意の出来事の文言でターンを止めない（候補を落とすだけ。全部落ちたら出来事なしで進む）
- `change_bond.characterIds` には触らない
- `validateCandidate` の既存の検査は変えない（新しいコードを1つ足すだけ）。契約（`src/contracts/`）は変えない
- `src/lib/engine` は LLM・DB・Next.js に依存しない。コメント・メッセージは日本語。`any` を使わない
- 完了の条件：`npm run typecheck`・`npm run lint`・`npm test` がすべて通る

## Review Focus

- **AIのIDがたまたま正しい場合**：衝突していないIDは付け替えない（`buildInitialWorld` の `ai-<n>` と同じく、衝突したときだけ）。→ Task 1 のテスト「衝突していないIDはそのまま」
- **付け替え先のIDが、すでに世界にある**：`ev-t3-1` などの付け替え先が履歴・事実・伏線にあれば、番号を進めて空いているIDにする。→ Task 1 のテスト「付け替え先が埋まっていれば番号を進める」
- **同じ回の2つの候補が同じ新しい事実IDを持つ**：候補はどれか1つしか採用されないので、候補をまたいだ事実・伏線IDの重複は付け替えない。出来事のIDだけは、同じ回の中で重ならないようにする。→ Task 1 のテスト
- **選択肢のタグが種類と違う（`話す（rest）` で kind が talk）／大文字（`(Talk)`）**：種類と違えば残す。大文字小文字は区別しない。→ Task 2 のテスト
- **元のAIの出力オブジェクトを書き換えない**：整形は新しい配列・オブジェクトを返す（`runTurn` は persona と元の状態を変更しない、という既存の約束と同じ）。→ Task 1・2 のテスト

---

### Task 1: 出来事の候補を整える `tidyEventCandidates`

**Files:**
- Create: `src/lib/engine/tidy.ts`
- Create: `src/lib/engine/tidy.test.ts`
- Modify: `src/lib/engine/index.ts`（`export * from "./tidy";` を足す）

**Interfaces:**
- Produces: `tidyEventCandidates(state: WorldState, candidates: readonly EventCandidate[], turn: number): EventCandidate[]`
  - `turn` は、その出来事が属するターン番号（`runTurn` では `start.turn + 1`、`try:simulation` では `state.turn + 1`）

ルール：
1. 出来事のID：`action-` で始まる／`state.eventHistory` にある／同じ回でそれより前の候補が使った、のどれかなら `ev-t{turn}-{n}` に付け替える。それ以外はそのまま。**付け替え先を決める前に、衝突していない元のIDを同じ回の全候補ぶん予約する**（候補が `action-t3`・`ev-t3-1` の順なら、先頭の付け替え先は `ev-t3-2`。後ろの有効な `ev-t3-1` を奪わない）。`n` は1から、履歴・予約済み・この回で付けたIDに当たらない最初の番号
2. `add_fact.fact.id`：`state.facts` にある／同じ候補でそれより前の `add_fact` が使った、なら `fact-t{turn}-{n}` に付け替え。`open_thread.thread.id` も同様に `state.threads` と同じ候補の中で見て `th-t{turn}-{n}`。**付け替え先を決める前に、その候補の中の衝突していない元のIDを予約する**（予約の範囲は各候補の中だけ）。番号は、state にあるID・その候補の予約済み・この呼び出しで付けたIDに当たらない最初の番号
3. 重複を除く（最初に出た順を保つ）：`involvedCharacterIds`・`causeEventIds`・`relatedPersonaFactIds`・`add_fact.characterIds`・`reveal_fact.characterIds`。`change_bond` は触らない
4. 入力を変更しない（候補全体を複製する必要はなく、変更する配列・オブジェクトだけを新しく作る）

- [ ] **Step 1: 失敗するテストを書く**（`src/lib/engine/tidy.test.ts`、`sampleState`・`samplePersona`・`candidate` は `./fixtures`）

```ts
describe("tidyEventCandidates", () => {
  it("衝突していないIDはそのまま", () => {
    const c = candidate({ id: "ev-new", effects: [{ type: "open_thread", thread: { id: "th-new", description: "x" } }] });
    expect(tidyEventCandidates(sampleState(), [c], 3)).toEqual([c]);
  });
  it("予約ID・履歴にあるID・同じ回の前の候補と同じIDは ev-t{turn}-{n} に付け替える", () => {
    const s = sampleState(); // eventHistory に ev-1, ev-2
    const out = tidyEventCandidates(s, [candidate({ id: "action-t3" }), candidate({ id: "ev-2" }), candidate({ id: "ev-x" }), candidate({ id: "ev-x" })], 3);
    expect(out.map((c) => c.id)).toEqual(["ev-t3-1", "ev-t3-2", "ev-x", "ev-t3-3"]);
  });
  it("付け替え先を決める前に、衝突していない元のIDを予約する（後ろの有効なIDを奪わない）", () => {
    const out = tidyEventCandidates(sampleState(), [candidate({ id: "action-t3" }), candidate({ id: "ev-t3-1" })], 3);
    expect(out.map((c) => c.id)).toEqual(["ev-t3-2", "ev-t3-1"]);
    const [c] = tidyEventCandidates(sampleState(), [candidate({ effects: [
      { type: "open_thread", thread: { id: "th-1", description: "a" } },
      { type: "open_thread", thread: { id: "th-t3-1", description: "b" } },
    ] })], 3);
    expect(c.effects.map((e) => e.type === "open_thread" && e.thread.id)).toEqual(["th-t3-2", "th-t3-1"]);
  });
  it("付け替え先が埋まっていれば番号を進める", () => {
    const s = sampleState();
    s.eventHistory.push({ ...s.eventHistory[0], id: "ev-t3-1" });
    expect(tidyEventCandidates(s, [candidate({ id: "action-t3" })], 3)[0].id).toBe("ev-t3-2");
  });
  it("既存の伏線と同じIDの新しい伏線を付け替えても、resolve_thread は元の伏線を指し、検証を通る", () => {
    const s = sampleState(); // th-1 が未解決
    const [c] = tidyEventCandidates(s, [candidate({ effects: [
      { type: "open_thread", thread: { id: "th-1", description: "新しい謎" } },
      { type: "resolve_thread", threadId: "th-1" },
    ] })], 3);
    expect(c.effects).toEqual([
      { type: "open_thread", thread: { id: "th-t3-1", description: "新しい謎" } },
      { type: "resolve_thread", threadId: "th-1" },
    ]);
    expect(validateCandidate(s, samplePersona(), c)).toEqual([]);
    const after = applyEffects(s, c.effects, c.id);
    expect(after.threads.find((t) => t.id === "th-1")?.resolved).toBe(true);
    expect(after.threads.find((t) => t.id === "th-t3-1")?.resolved).toBe(false);
  });
  it("既存の事実と同じIDの新しい事実、同じ候補の中で重なる新しい事実は付け替える。reveal_fact の factId は変えない", () => {
    // fact-ability は既存。add_fact fact-ability → fact-t3-1、2つ目の add_fact fact-z と3つ目の fact-z → fact-z と fact-t3-2
    // reveal_fact { factId: "fact-ability" } はそのまま
  });
  it("同じ回の別の候補どうしで新しい事実IDが同じでも、付け替えない（採用されるのは1つだけ）", () => {
    // 候補1・候補2 がどちらも add_fact fact-z → 両方 fact-z のまま
  });
  it("集合の欄の重複を除き、change_bond の [A, A] は触らない", () => {
    // involvedCharacterIds ["npc-a","npc-a"] → ["npc-a"]、add_fact/reveal_fact の characterIds も同様
    // change_bond { characterIds: ["npc-a","npc-a"] } はそのまま
  });
  it("入力の候補を変更しない", () => {
    const c = candidate({ id: "action-t3", involvedCharacterIds: ["npc-a", "npc-a"] });
    const before = structuredClone(c);
    tidyEventCandidates(sampleState(), [c], 3);
    expect(c).toEqual(before);
  });
});
```

コメントだけのテストは、上の値でアサーションを書く（`sampleState` の実際の人物ID・事実IDに合わせる）。

- [ ] **Step 2: 失敗を確かめる** — Run: `npx vitest run src/lib/engine/tidy.test.ts` / Expected: FAIL（`tidyEventCandidates` が無い）
- [ ] **Step 3: `src/lib/engine/tidy.ts` に `tidyEventCandidates` を実装し、`index.ts` から export する**
- [ ] **Step 4: 通ることを確かめる** — Run: `npx vitest run src/lib/engine/tidy.test.ts` / Expected: PASS
- [ ] **Step 5: コミット** — `git commit -m "feat(engine): 出来事の候補の新しいIDの衝突と集合の重複をプログラムで整える"`

---

### Task 2: 選択肢の文言の末尾のタグを取り除く `tidyChoiceLabels`

**Files:**
- Modify: `src/lib/engine/tidy.ts`
- Modify: `src/lib/engine/tidy.test.ts`

**Interfaces:**
- Produces: `tidyChoiceLabels(choices: readonly Choice[]): Choice[]`

ルール：
- 取り除く候補：`label` の末尾の `[（(]\s*{intent.kind}\s*[）)]`（前の空白ごと。大文字小文字は区別しない）。kind と違うタグ・末尾でないタグは残す
- 並び順に依存させない：先に全部の「取り除いた後の文言」を出す。取り除いた後の文言が空、またはほかの選択肢の「取り除いた後の文言」か「元の文言」と同じなら、その選択肢は元の文言に戻す（1回の判定で足りる：残る文言は、ほかのどの元の文言とも違うので、戻した選択肢と重ならない）
- `label` 以外は変えない。入力を変更しない

- [ ] **Step 1: 失敗するテストを書く**

```ts
describe("tidyChoiceLabels", () => {
  const ch = (id: string, label: string, kind: ActionKind = "talk"): Choice => ({
    id, label, kind: "persona_aligned",
    intent: { kind, targetCharacterId: null, factId: null, approach: "normal", summary: "s" },
  });
  it("末尾の、種類と一致するタグを取り除く（全角・半角・大文字）", () => {
    expect(tidyChoiceLabels([ch("a", "友人Aに話しかける（talk）"), ch("b", "休む (Rest)", "rest")]).map((c) => c.label))
      .toEqual(["友人Aに話しかける", "休む"]);
  });
  it("種類と違うタグ・末尾でないタグは残す", () => {
    expect(tidyChoiceLabels([ch("a", "話す（rest）"), ch("b", "（talk）で話す")]).map((c) => c.label))
      .toEqual(["話す（rest）", "（talk）で話す"]);
  });
  it("取り除くと空になるなら元のまま", () => {
    expect(tidyChoiceLabels([ch("a", "（talk）")])[0].label).toBe("（talk）");
  });
  it("取り除いた結果が重なるものは、重なった全部を元に戻す（並び順を入れ替えても同じ）", () => {
    const a = ch("a", "話す（talk）"), b = ch("b", "話す (talk)");
    expect(tidyChoiceLabels([a, b]).map((c) => c.label)).toEqual(["話す（talk）", "話す (talk)"]);
    expect(tidyChoiceLabels([b, a]).map((c) => c.label)).toEqual(["話す (talk)", "話す（talk）"]);
  });
  it("取り除いた結果が、ほかの選択肢の元の文言と重なるなら元に戻す", () => {
    expect(tidyChoiceLabels([ch("a", "話す"), ch("b", "話す（talk）")]).map((c) => c.label)).toEqual(["話す", "話す（talk）"]);
  });
  it("入力を変更しない", () => {
    // ch("a","話す（talk）") を渡したあとも、元の label は "話す（talk）"
  });
});
```

- [ ] **Step 2: 失敗を確かめる** — Run: `npx vitest run src/lib/engine/tidy.test.ts` / Expected: FAIL（`tidyChoiceLabels` が無い）
- [ ] **Step 3: `tidyChoiceLabels` を実装する**
- [ ] **Step 4: 通ることを確かめる** — Expected: PASS
- [ ] **Step 5: コミット** — `git commit -m "feat(engine): 選択肢の文言の末尾の行動の種類のタグをプログラムで取り除く"`

---

### Task 3: 出来事の文のUUIDで候補を落とす（`validateCandidate` の新しいコード）

**Files:**
- Modify: `src/lib/engine/validate.ts`
- Test: `src/lib/engine/engine.test.ts`（`validateCandidate` の既存の describe に足す）

**Interfaces:**
- Produces: `ValidationIssue["code"]` に `"INTERNAL_ID_IN_TEXT"` を追加

ルール：`title`・`description`・`decisionQuestion`（null なら見ない）に `/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i` が当たれば、欄ごとに1件の issue（メッセージ例：`要約に内部のID（UUID）が混ざっている`）。

- [ ] **Step 1: 失敗するテストを書く**
  - `description` に `"…3f2a9c1e-8b4d-4e2a-9f1c-0a1b2c3d4e5f…"` → codes に `"INTERNAL_ID_IN_TEXT"` が含まれる
  - `title`・`decisionQuestion` でも同じ
  - ハイフンの無い32桁（`3f2a9c1e8b4d4e2a9f1c0a1b2c3d4e5f`）や `fact-ability` は issue にならない
  - `relatedPersonaFactIds` にUUIDがあっても issue にならない（文の欄だけを見る）
- [ ] **Step 2: 失敗を確かめる** — Run: `npx vitest run src/lib/engine/engine.test.ts` / Expected: FAIL
- [ ] **Step 3: `validate.ts` に実装する**（コードの型の union に足し、`validateCandidate` の先頭付近で3欄を見る）
- [ ] **Step 4: 通ることを確かめる** — Expected: PASS
- [ ] **Step 5: コミット** — `git commit -m "feat(engine): 出来事の文に内部のID（UUID）が混ざった候補を落とす"`

---

### Task 4: 本番・try:simulation・初期の世界で整形を通す

**Files:**
- Modify: `src/server/simulation/turn.ts`（検証の直前に `tidyEventCandidates`、`proposeChoices` の結果に `tidyChoiceLabels`）
- Modify: `scripts/try-simulation.mts`（検証の直前に `tidyEventCandidates(state, output.candidates, state.turn + 1)`）
- Modify: `src/server/world.ts`（`buildInitialWorld` の戻りの `choices` に `tidyChoiceLabels`）
- Test: `src/server/simulation/turn.test.ts`、`src/app/api/worlds/create-world.test.ts`

**Interfaces:**
- Consumes: Task 1 `tidyEventCandidates`、Task 2 `tidyChoiceLabels`、Task 3 `INTERNAL_ID_IN_TEXT`

`turn.ts`：`const candidates = tidyEventCandidates(atEvent, output.candidates, start.turn + 1);` を作り、`valid` はこれから絞る。

- [ ] **Step 1: 失敗するテストを書く（`turn.test.ts`）**
  - 「世界の出来事の候補がすべてUUIDで落ちても、世界の出来事なしでターンが最後まで進む」：`SpyAi(async () => ({ candidates: [eventCandidate({ category: …タネ…, description: "3f2a9c1e-8b4d-4e2a-9f1c-0a1b2c3d4e5f が気になる" })] }))`、`worldEvent: "always"` → `event_selected` 無し、`result.elapsedDays` が7、`narrative_delta` があり、`result.choices` が2件以上
  - 「AIが予約ID（次の行動のID）を使った出来事は、付け替えて採用する」：**既存のテスト「世界の出来事が次の行動 ID を使っても、保留中の決断や重複した履歴を作らない」を、この設計で変わる振る舞いに合わせて書き直す**（設計どおりの仕様変更。テストの目的＝保留中の決断が予約IDを指さない・履歴のIDが重複しない、は保つ）：
    - 1ターン目：`event_selected` があり、その `id` は `action-` で始まらない。`pendingDecision.eventId` はその新しいID
    - 2ターン目：履歴の `action-t{turn+2}` は1件だけで、その `outcome` は2ターン目の outcome、**その `causeEventIds` は付け替え後の出来事のID**（決断への応答が正しい出来事につながる。`turn.ts` の `applyAction` の `causeEventIds`）。履歴のIDに重複が無い
  - 「次の選択肢の文言の末尾のタグを取り除く」：`proposeChoices` を差し替えて `話しかける（talk）` を返させ、`result.choices[0].label` が `話しかける`
- [ ] **Step 2: 失敗を確かめる** — Run: `npx vitest run src/server/simulation/turn.test.ts` / Expected: 予約IDのテストとタグのテストが FAIL。UUIDの完走テストは Task 3 の時点で通り得る（検証で落とす仕組みが Task 3 で入るため）ので、通っていてよい
- [ ] **Step 3: `turn.ts`・`try-simulation.mts`・`world.ts` に組み込む**
- [ ] **Step 4: 初期の世界のテストを足す** — `createInitialWorld` が `休む（rest）`（kind rest）を返すとき、保存・返却される最初の選択肢の文言が `休む`。既存のテストファイルの書き方（mock の差し替え方）に合わせる
- [ ] **Step 5: 通ることを確かめる** — Run: `npm run typecheck && npm run lint && npm test` / Expected: すべて PASS
- [ ] **Step 6: コミット** — `git commit -m "feat: 出来事と選択肢の整形を本番・try:simulation・初期の世界で通す"`

---

### Task 5: 9Bで参考の計測

- [ ] **Step 1:** LM Studio に `qwen_qwen3.5-9b` が読み込まれ、`/api/system/health` が lmstudio / READY であることを確かめる
- [ ] **Step 2:** `npm run try:simulation -- 3` と `npm run try:turn -- heavy 3` を流し、採用数・所要時間・作り直し・`✗` の理由を記録する（合否には使わない。2026-12-15の計測は simulation 2/3、heavy 2/3）
- [ ] **Step 3:** 結果を人間に報告する（PR #19 の説明への追記は人間と相談してから）
