# 行動で未来が変わるターン 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** プレイヤーの行動 → プログラムが数値から確率で結果を決める → 日付の順に時間を進める → ときどき世界の出来事 → AIが描写、の1ターンを、エンジンとAIの関数として動かす（API・DB・画面は範囲外）。

**Architecture:** 数値・確率・時間・出来事の起こし方・行動の形の検証は、すべて `src/lib/engine` の純粋な関数にする。AIは「自由入力の読み替え（世界のルールに反するかの判定を含む）」「タネに沿った世界の出来事（1〜2件）」「描写」「選択肢（行動の形つき）」だけを担う。1ターンの組み立ては `src/server/simulation/turn.ts` の `runTurn` が行い、途中経過はAPIのストリームと同じ形で返し、最後に確定した結果を返す。

**Tech Stack:** TypeScript / zod 4 / Vitest。新しいライブラリは入れない。

**Spec:** [docs/superpowers/specs/2026-12-03-action-driven-turn-design.md](../specs/2026-12-03-action-driven-turn-design.md)

## Global Constraints

- [AGENTS.md](../../../AGENTS.md) に従う。特に：`src/lib/engine` はLLM・DB・Next.jsに依存しない／AIの出力は必ずスキーマで強制・検証する／何が起きたかを決めるのはプログラム／`AI_PROVIDER=groq・lmstudio・mock` のどれでも動く／`WorldLineAi` に足したメソッドは `mock.ts` にも実装し `mock.test.ts` で確かめる
- 範囲外：`src/app/api/**/route.ts`（`availability` は `planned` のまま）、`prisma/`、画面、`llm.ts` の `inferPersonaFacts`・`proposeWorldSetup`・`createInitialWorld`
- **各タスクの最後で `npm run typecheck`・`npm run lint`・`npm test` がすべて通ること。** 型や契約を変えるタスクは、利用側（`mock.ts`・`llm.ts`・`scripts/*.mts`）、既存テストの固定データ（`src/lib/api/client.test.ts`・`src/contracts/contracts.test.ts`・`src/lib/engine/fixtures.ts` など）、`docs/openapi.json`（`npm run openapi`）を **同じタスクで** 移す。テストの観点は消さない
- 数値はすべて **0〜100の整数**。適用するときに必ず丸める。1つの効果で動く量は最大15、1件の出来事（または行動の結果）で同じ対象が動く量の合計も最大15
- 身近な人は呼び名とひとことだけ（実名の欄を作らない）。呼び名は最大20文字、ひとことは最大100文字、身近な人のIDは最大90文字
- 行動の結果で **新しい** 事実・伏線を増やさない。AIが判定してよいのは「自由入力が世界のルール（自由文）に反するか」だけ（設計書 6.4.1）
- 時間を進めている間にAIを呼ばない。時間は日付の順に進める（設計書 6.6）
- 乱数は `Rng`（`src/lib/engine/scoring.ts` の型）を引数で受け取る。テストでは `seededRng` で固定する
- ログに、ユーザーの入力・AIに送った内容・AIの生成文を出さない（設計書 8.1）
- コメント・エラーメッセージは日本語。`any` を使わない

## 契約で済んでいること（2026-12-03、コミット e10ff07・以降）

**型と契約（形）は先に入れてある。各タスクでは、下の「済み」の型を作り直さず、使ってロジックとテストを作る。** 形を変えたくなったら、先に人間に相談する（AGENTS.md §1）。

| タスク | 済み（使うだけ） | 残り（このタスクで作る） |
|---|---|---|
| Task 2 | `Score100`・`Stat`・`Protagonist.stats`・`Character.trust`・`Character.registeredPersonId`・`Bond`・`WorldState.bonds`・`OutcomeLevel`・`EventRecord.outcome`・`PendingDecision`・`WorldState.pendingDecision`・`WorldEffect` の3種（`change_stat`・`change_trust`・`change_bond`）・`MAX_EFFECT_DELTA`・固定データと mock の値・古いコメントの削除 | `applyEffects`・`appendEvent`・数値の丸めと上限・新しい効果の `validateCandidate` と `applyEvent` での扱い（**今は新しい効果は無視されている**）とそのテスト |
| Task 3 | `RelationKind`・`RegisteredPerson`・`UserPersona.people`・`CreatePersonaRequest.people`・`UpdatePersonaRequest.people`（IDの重複拒否・未知の項目の拒否）・`updatePersona` の `CONFLICT`・数値なしの `InitialWorldOutput`・`samplePersona()` の身近な人2人 | `relations.ts` のすべての関数・`port.ts` の `createInitialWorld` の説明（追加の人物だけを出す）とそのテスト |
| Task 4 | `ActionKind`・`ActionApproach`・`ActionIntent`（`feasible` なし）・`ActionInterpretation` | `ActionOutcome` と `action.ts` のすべて |
| Task 5 | なし | すべて（`TimeSkip` は `src/contracts/schemas.ts` にあるまま使ってよい。移すのは任意） |
| Task 6 | `Choice.intent`（必須）・`EventCandidate.decisionQuestion`・`buildSimulationOutputSchema` の `decisionQuestion`・プロンプトの `decisionQuestion` の指示・`ActionInterpretationOutput`・mock の選択肢の行動の形と決断の問い | 動的なスキーマ（`buildActionIntentSchema`・`buildChoicesOutputSchema`・`buildInterpretationSchema`・タネつきの `buildSimulationOutputSchema`）・`validateCandidate` の `OUT_OF_SEED`（`DECISION_QUESTION_MISSING` は済み）・`WorldLineAi` の変更・`llm.ts`・プロンプト・`try-simulation.mts` |
| Task 7 | `TurnStreamEvent` の `action_resolved`・`WorldNodeSummary.eventTitle` の説明・`PublicWorldState`（`WorldNode.state`）・公開用の選択肢（`WorldNode.choices` は `intent` なし）・`AdvanceRequest.requestId`・開始前にだけ返すエラー（`VALIDATION_ERROR`・`NOT_FOUND`・`CONFLICT`・`REQUEST_IN_PROGRESS`。`preStreamOnlyErrors`。ストリームの途中はAIのエラーと `INTERNAL_ERROR` だけ）・空白だけの決断の問いを落とす検証・`docs/api.md` のストリームと再送の説明 | `runTurn` とそのテスト・`action_resolved` を含むストリームの `client.test.ts` |

API実装（範囲外）のときは、内部の `WorldState` を `PublicWorldState` に、内部の選択肢（`intent` つき）を公開用の選択肢に変換して返すこと。`intent` つきの選択肢はサーバー（DB）に保存し、`choiceId` から引いて `runTurn` に渡す（設計書 11章）。

## Review Focus

1. **自由入力に、世界にいない人物や曖昧な相手が出てくる**（「隣の席の人に話しかける」）→ 相手なし・種類「その他」として扱い、落ちない（Task 6）
2. **成功確率が0や1に張り付く** → 「休む」以外は必ず5〜95%に収まる（Task 3）
3. **何十ターン続けても数値が0〜100を外れない**（大きな変化が続く、AIが大きな変化を提案する）→ 適用時に丸め、合計にも上限（Task 1・Task 7）
4. **身近な人を1人も登録していない人物像** → 初期世界も世界の出来事も、AIが作った人物だけで動く（Task 2・Task 4）
5. **前のターンの選択肢が、今の状態では使えない**（相手がいない、主人公が知らない事実を打ち明ける）→ その行動の形は使わず、選択肢の文を読み替え直す（Task 7）

---

## ファイル構成

| ファイル | 変更 | 責任 |
|---|---|---|
| `src/server/ai/gateway.ts` | 変更 | ログに入力や生成文を出さない |
| `src/lib/engine/schema.ts` | 変更 | 数値・身近な人・行動の形・結果・保留中の決断・数値を変える効果の型 |
| `src/lib/engine/apply.ts` / `validate.ts` | 変更 | 効果の適用を「状態を変える」と「ターンを進める」に分ける。数値の丸めと上限。タネの範囲の検証 |
| `src/lib/engine/relations.ts` | 新規 | 身近な人から登場人物を作る・信頼と親しさの初期値・親しさの読み取り |
| `src/lib/engine/action.ts` | 新規 | 行動の形の検証・成功確率・抽選・結果の効果・行動の記録 |
| `src/lib/engine/time.ts` | 新規 | 進める期間・日付・時間の経過による数値の変化 |
| `src/lib/engine/world-events.ts` | 新規 | 世界の出来事を起こすか・いつ・タネ選び |
| `src/lib/engine/simulation-schema.ts` / `action-schema.ts`（新規） | 変更・新規 | AIに渡すスキーマ（実在IDとタネの範囲に絞る） |
| `src/contracts/ai.ts` / `schemas.ts` | 変更 | AI出力の形、人物像の身近な人、ストリームの行動の結果 |
| `src/server/ai/port.ts` / `llm.ts` / `mock.ts`、`src/server/simulation/prompts.ts` | 変更 | AIの入口・実機・mock・プロンプト |
| `src/server/simulation/turn.ts` | 新規 | 1ターンの組み立て `runTurn` |
| `scripts/try-turn.mts`・`package.json` | 新規・変更 | 実機で固定のケースを動かし、使用量・429・時間を測る |

---

### Task 1: ログに入力や生成文を出さない（✅ 完了：コミット 23b917c・a3c3ee3）

2026-12-03に実装済み。設計書 8.1 の決まり（上流のコードは知っているものだけ、検証エラーは種別と件数だけ、429は上限の種類と数字だけ、使用量に試行番号）で実装した。下の「Produces」の「`detail` をそのまま出してよい」は採用していない。新しいコードも同じ決まりに従う。以下は記録として残す。

**Files:**
- Modify: `src/server/ai/gateway.ts`
- Test: `src/server/ai/gateway.test.ts`

**Interfaces:**
- Produces: ログの決まり。HTTPのエラー（429以外）は `AIサービスがエラーを返しました（HTTP ${status}、${code ?? "コードなし"}）` だけ。構造化出力の検証の失敗は `AI構造化出力の検証に失敗しました（${attempt}/${max}）` と、zodの場合はエラーの **件数と場所（path）だけ**、Groqの `json_validate_failed` の場合はコードだけ。429のときは、`detail`（組織の上限と使用量の数字だけを含む）を `console.warn` に出してよい
- [ ] **Step 1: 失敗するテストを書く**
  - `HTTP 400 の detail に入力の文が含まれていても、ログに出ない`（`detail` に「秘密の入力」を入れ、`console.error` の呼び出し内容に含まれないこと）
  - `出力の検証に失敗したとき、ログに生成文が出ない`（生成文に「秘密の生成文」を入れた不正なJSON・スキーマ違反のどちらでも）
  - `json_validate_failed の detail（生成文を含みうる）はログに出ない`
  - `429 の detail（上限と使用量）はログに出る`
- [ ] **Step 2:** `npx vitest run src/server/ai/gateway.test.ts` → FAIL
- [ ] **Step 3:** 実装する
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `fix(ai): ログにユーザーの入力やAIの生成文が混ざらないようにする`

### Task 2: 数値・結果・保留中の決断と、数値を変える効果

**Files:**
- Modify: `src/lib/engine/schema.ts`、`apply.ts`、`validate.ts`、`fixtures.ts`、`src/server/ai/mock.ts`、`src/lib/api/client.test.ts`（固定データ）
- Test: `src/lib/engine/engine.test.ts`
- Regenerate: `docs/openapi.json`

**Interfaces:**
- Produces（`schema.ts`）：
  - `Stat = z.enum(["stamina", "morale", "reputation", "mastery"])`（体力・気力・信用・能力の習熟）、`Score100 = z.number().int().min(0).max(100)`
  - `Protagonist.stats: z.object({ stamina: Score100, morale: Score100, reputation: Score100, mastery: Score100 })`
  - `Character.trust: Score100`、`Character.registeredPersonId: EntityId.nullable()`
  - `Bond = z.object({ characterIds: z.tuple([EntityId, EntityId]), closeness: Score100 })`（IDは辞書順で小さい方が先）、`WorldState.bonds: z.array(Bond)`
  - `OutcomeLevel = z.enum(["success", "partial", "failure"])`、`EventRecord.outcome: OutcomeLevel.nullable()`（行動の記録だけ値を持つ。世界の出来事は null）
  - `PendingDecision = z.object({ eventId: EntityId, question: z.string().min(1).max(200) })`、`WorldState.pendingDecision: PendingDecision.nullable()`
  - `WorldEffect` に追加：`{ type: "change_stat", stat: Stat, delta: number }`、`{ type: "change_trust", characterId, delta: number }`、`{ type: "change_bond", characterIds: [EntityId, EntityId], delta: number }`
  - `MAX_EFFECT_DELTA = 15`
- Produces（`apply.ts`）：
  - `applyEffects(state: WorldState, effects: WorldEffect[], originEventId: string): WorldState`（ターン・日付・履歴は変えない。同じ対象への変化は、この呼び出しの中での合計を ±15 に収める）
  - `appendEvent(state: WorldState, record: EventRecord): WorldState`
  - `applyEvent` は今と同じ振る舞いを保つ（上の2つ＋ターンと日付を進める。記録の `outcome` は null）
- [ ] **Step 1: 失敗するテストを書く**（`describe("数値を変える効果")`）
  - `change_stat は値を足し、0〜100に丸める`：50＋10 → 60、95＋10 → 100、5−10 → 0
  - `1つの効果で動く量は15まで`：+40 → +15
  - `同じ対象への変化は合計で15まで`：同じ人物へ +10 と +10 → +15
  - `change_trust は指定した人物だけを変える`、`change_bond はIDの順番が逆でも同じ組を変え、組が無ければ初期値40から作る`
  - `applyEffects はターン・日付・履歴を変えない`、`applyEvent は今までどおりターンを1進め、記録の outcome は null`
  - `validateCandidate：存在しない人物の change_trust / change_bond は UNKNOWN_CHARACTER`
- [ ] **Step 2:** `npx vitest run src/lib/engine/engine.test.ts` → FAIL
- [ ] **Step 3:** 実装する。`sampleState()` に `stats: { stamina: 60, morale: 55, reputation: 50, mastery: 30 }`、友人A `trust: 70`・先生 `trust: 50`、`registeredPersonId: null`、`bonds: [{ characterIds: ["npc-a", "npc-prof"], closeness: 40 }]`、`pendingDecision: null`、履歴に `outcome: null` を足す。`mock.ts`・`client.test.ts` の固定データも新しい形にする。`schema.ts` の `CandidateScores` の上に残っている古いコメント（「LLMによる自己評価」）を消す
- [ ] **Step 4:** `npm run openapi && npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(engine): 主人公の数値・信頼・親しさ・保留中の決断と、数値を変える効果を追加する`

### Task 3: 身近な人の登録と、初期の関係

**Files:**
- Create: `src/lib/engine/relations.ts`
- Modify: `src/lib/engine/schema.ts`（`UserPersona`）、`src/contracts/schemas.ts`（`CreatePersonaRequest`・`UpdatePersonaRequest`）、`src/contracts/ai.ts`（`InitialWorldOutput`）、`src/server/ai/port.ts`（`createInitialWorld` の説明）、`src/server/ai/mock.ts`、`src/lib/engine/fixtures.ts`、`src/contracts/contracts.test.ts`（固定データが新しい形で通るように）
- Test: `src/lib/engine/relations.test.ts`（新規）、`src/server/ai/mock.test.ts`、`src/contracts/contracts.test.ts`
- Regenerate: `docs/openapi.json`

**Interfaces:**
- Produces：
  - `RelationKind = z.enum(["friend", "school_work", "family", "partner", "senior_junior", "other"])`
  - `RegisteredPerson = z.object({ id: z.string().min(1).max(90), nickname: z.string().trim().min(1).max(20), relation: RelationKind, note: z.string().trim().max(100) })`、`UserPersona.people: z.array(RegisteredPerson).max(8)`
  - `CreatePersonaRequest.people`：`id` を除く3欄の配列（最大8人、`default([])`）
  - `UpdatePersonaRequest.people`：任意。各要素は `id` が任意（あれば既存の人を更新、無ければ新規）。**省略 = 変えない、`[]` = 全員消す**。同じ `id` が2回あればスキーマで拒否する（`refine`）。説明文に「呼び名で登録する（実名は書かない）」「登録の変更は、作成済みの世界線には反映しない」「その人物像に無い `id` は CONFLICT」と書き、`endpoints.updatePersona.errors` に `CONFLICT` を足す（リクエストの形はすでに未知の項目を拒否する `strictObject`。新しく足す要素の形も `strictObject` にする）
  - `InitialWorldOutput.characters` は数値なしの `CharacterDraft`（`Character` から `trust`・`registeredPersonId` を除く、`.min(1).max(5)`。登録した人以外の **追加の** 人物）、`InitialWorldOutput.protagonist` は `stats` を除いた `ProtagonistDraft`
  - `relations.ts`：
    - `INITIAL_STATS: Protagonist["stats"]`（すべて50）
    - `charactersFromPeople(people: RegisteredPerson[]): Character[]`（ID は `p-${person.id}`、`name` は呼び名、`role` は区分の日本語名＋ひとこと）
    - `initialTrust(relation: RelationKind | null): number`（AIが作った人物は null）
    - `initialBonds(characters: Character[], people: RegisteredPerson[]): Bond[]`
    - `buildInitialState(draft: InitialWorldOutput, input: { persona: UserPersona; premise: string; rules: WorldRule[]; startDate: string }): WorldState`
    - `getCloseness(state: WorldState, a: string, b: string): number`（組が無ければ40）
- [ ] **Step 1: 失敗するテストを書く**（`relations.test.ts` ほか）
  - `charactersFromPeople：呼び名と区分から人物を作り、registeredPersonId を持つ。90文字のIDでも人物のIDは100文字以内`
  - `initialTrust：恋人・家族・友人は、その他・AIが作った人物（null）より高い`
  - `initialBonds：登録した人どうしの全組を作り、同じ区分の組は違う区分の組より親しい`
  - `buildInitialState：登録した人が全員登場人物になり、数値は0〜100の整数、主人公の数値は INITIAL_STATS、pendingDecision は null`
  - `buildInitialState：身近な人が0人でも、AIの人物だけで状態を作れる`
  - `getCloseness：組が無ければ40、IDの順番によらない`
  - `CreatePersonaRequest：people を省略すると []、呼び名が21文字・IDが91文字なら検証エラー`
  - `UpdatePersonaRequest：people を省略したリクエストと people: [] のリクエストは区別できる。同じ id が2回あれば検証エラー。people の要素に未知の項目があれば検証エラー`
  - `mock.test.ts`：`createInitialWorld の出力を buildInitialState に通すと、登録した人が全員いる`
- [ ] **Step 2:** `npx vitest run src/lib/engine/relations.test.ts src/server/ai/mock.test.ts src/contracts` → FAIL
- [ ] **Step 3:** 実装する。初期値の具体的な数は作る人が決めてよい（テストの大小関係を満たすこと）。`samplePersona()` に `{ id: "p-1", nickname: "タク", relation: "friend", note: "お調子者" }`、`{ id: "p-2", nickname: "ミナ", relation: "school_work", note: "しっかり者" }` を足す
- [ ] **Step 4:** `npm run openapi && npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(engine): 身近な人の登録と、初期の信頼・親しさを追加する`

### Task 4: 行動の形・検証・結果

**Files:**
- Create: `src/lib/engine/action.ts`
- Modify: `src/lib/engine/schema.ts`、`src/lib/engine/index.ts`
- Test: `src/lib/engine/action.test.ts`（新規）

**Interfaces:**
- Consumes: Task 2 の `applyEffects`・`appendEvent`・`OutcomeLevel`、`Rng`
- Produces（`schema.ts`）：
  - `ActionKind = z.enum(["talk", "reveal", "help", "confront", "use_ability", "work", "rest", "other"])`、`ActionApproach = z.enum(["careful", "normal", "bold"])`
  - `ActionIntent = z.object({ kind: ActionKind, targetCharacterId: EntityId.nullable(), factId: EntityId.nullable(), approach: ActionApproach, summary: z.string().min(1).max(100) })`（`feasible` は持たない）
  - `ActionInterpretation = z.object({ intent: ActionIntent, feasible: z.boolean() })`（自由入力の読み替えの結果だけが持つ。設計書 6.4.1）
  - `ActionOutcome = z.object({ level: OutcomeLevel, chance: z.number(), effects: z.array(WorldEffect) })`
- Produces（`action.ts`）：
  - `validateIntent(intent: ActionIntent, state: WorldState): ValidationIssue[]`（相手は実在する人物か、`factId` は **主人公が知っている** 事実か。`ValidationIssue` の `code` に `UNKNOWN_CHARACTER`・`UNKNOWN_FACT`・`FACT_UNKNOWN_TO_PROTAGONIST` を使う）
  - `actionCategory(kind: ActionKind): EventCategory`（talk・reveal・help・confront → relationship、use_ability・other → protagonist、work・rest → daily）
  - `successChance(intent: ActionIntent, state: WorldState): number`
  - `resolveAction(intent: ActionIntent, state: WorldState, rng: Rng, options?: { feasible?: boolean }): ActionOutcome`（`validateIntent` に通った行動の形が前提。`feasible` の既定は true。false なら抽選せず必ず failure。選択肢から選んだ行動では渡さない）
  - `applyAction(state: WorldState, intent: ActionIntent, outcome: ActionOutcome, at: string): { state: WorldState; eventId: string }`（記録のIDは `action-t${state.turn + 1}`、タイトルは要約、カテゴリは `actionCategory`、`outcome` は結果。ターンと日付は変えない）

考え方（値は作る人が決める）：行動の種類ごとに効く数値を1つ決め（talk・confront・reveal → 気力、help・work → 体力、use_ability → 習熟）、数値と相手の信頼が高いほど上げる。慎重は確率が上がり変化が小さい、大胆は確率が下がり変化が大きい。結果の効果は表で決め、`reveal` が成功し `factId` があれば相手への `reveal_fact` を含める。

- [ ] **Step 1: 失敗するテストを書く**
  - `validateIntent：実在しない相手は UNKNOWN_CHARACTER、主人公が知らない事実は FACT_UNKNOWN_TO_PROTAGONIST、どちらも null なら問題なし`
  - `successChance：効く数値が高いほど上がる、相手の信頼が高いほど上がる、慎重 > ふつう > 大胆`
  - `successChance：rest 以外は、数値0/100・信頼0/100・3つのやり方の全組み合わせで 0.05〜0.95`、`rest は 1`
  - `resolveAction：feasible=false なら必ず failure。省略（選択肢から選んだ行動）なら抽選する`
  - `resolveAction：同じシードなら同じ結果。1000回抽選した成功の割合が successChance と ±0.05 以内`
  - `resolveAction：reveal が成功し factId があれば、相手への reveal_fact を含む。失敗なら含まない`
  - `resolveAction：結果の効果に add_fact・open_thread を含まない`
  - `applyAction：履歴に action-t3 を足し、outcome を持ち、カテゴリは actionCategory、ターンと日付は変えない`
- [ ] **Step 2:** `npx vitest run src/lib/engine/action.test.ts` → FAIL
- [ ] **Step 3:** 実装する
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(engine): 行動の形を検証し、成功確率と結果を数値から決める`

### Task 5: 時間の経過と、世界の出来事の起こし方

**Files:**
- Create: `src/lib/engine/time.ts`、`src/lib/engine/world-events.ts`
- Modify: `src/lib/engine/schema.ts`（`TimeSkip` を移す）、`src/contracts/schemas.ts`（engine から import）、`src/lib/engine/index.ts`
- Test: `src/lib/engine/time.test.ts`、`src/lib/engine/world-events.test.ts`（新規）

**Interfaces:**
- Consumes: Task 2・3 の型と `getCloseness`、Task 4 の `ActionKind`・`OutcomeLevel`、`CATEGORY_INTENSITY`・`categoryCounts`、`Rng`
- Produces（`time.ts`）：
  - `skipDays(skip: TimeSkip): number`（hours → 0.25、day → 1、week → 7、month → 30、year → 365）
  - `addDays(iso: string, days: number): string`
  - `advanceTime(state: WorldState, days: number): WorldState`（数値の小さな変化だけ。日付・ターン・履歴は変えない。0日なら何も変えない）
- Produces（`world-events.ts`）：
  - `WorldEventSeed = { category: EventCategory; characterIds: string[]; threadId: string | null; causeEventIds: string[]; withoutProtagonist: boolean }`
  - `shouldTriggerWorldEvent(state: WorldState, input: { days: number; actionLevel: OutcomeLevel; actionKind: ActionKind }, rng: Rng): boolean`
  - `chooseWorldEventSeed(state: WorldState, persona: UserPersona, actionEventId: string, rng: Rng): WorldEventSeed`
  - `pickEventDay(days: number, rng: Rng): number`（0〜days）

考え方（値は作る人が決める）：`advanceTime` は体力・気力が中間へ少しずつ戻り、長く関わらない人との親しさが少し下がる。**1年進めても0や100に張り付かない**。起きる確率は基本約1/3で、古い未解決の伏線・長い期間で上がり、`reveal`・`confront` に成功したターンは下がる。タネは直近の流れに合うカテゴリを抽選し、人物は登録した人を優先し、登録した人が2人以上なら一定の確率で友人同士の出来事（`withoutProtagonist: true`、親しい組を選びやすい）にする。伏線は古い未解決のものを優先し、`causeEventIds` に行動の記録を入れる。

- [ ] **Step 1: 失敗するテストを書く**
  - `time.test.ts`：`skipDays の値`、`advanceTime は日付・ターン・履歴を変えない`、`0日なら状態は同じ`、`365日進めても、初期値0と100のどちらからでも、すべての数値が5〜95に収まる整数`、`100日を1回進めた結果と、50日を2回進めた結果の差が小さい（各数値で±3以内）`（日付の順に分けて進めても大きく変わらないこと）
  - `world-events.test.ts`：
    - `shouldTriggerWorldEvent：2000回抽選すると、1日進めたときの割合は0.2〜0.45、1年進めたときはそれより高い`
    - `古い未解決の伏線があると、無いときより起きやすい`、`reveal に成功したターンは、失敗したターンより起きにくい`
    - `chooseWorldEventSeed：登録した人がいれば、選ばれる人物の7割以上が登録した人`
    - `登録した人が2人以上いると withoutProtagonist=true のタネも出る。0人なら、AIが作った人物から選ぶ`
    - `causeEventIds に行動の記録のIDを含む`、`pickEventDay は0〜daysの範囲`
- [ ] **Step 2:** `npx vitest run src/lib/engine/time.test.ts src/lib/engine/world-events.test.ts` → FAIL
- [ ] **Step 3:** 実装する（`TimeSkip` の形は変えないので、`docs/openapi.json` が変わらないことを `npm run openapi:check` で確かめる）
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(engine): 時間の経過と、世界の出来事を起こす条件・タネを決める`

### Task 6: AIに渡すスキーマと、AIの入口・mock・実機・プロンプト

型の変更（`Choice.intent` の必須化、`proposeEvents` の引数）と、その利用側をまとめて移すため、スキーマとAIの実装を1つのタスクにする。

**Files:**
- Create: `src/lib/engine/action-schema.ts`
- Modify: `src/lib/engine/simulation-schema.ts`、`src/lib/engine/validate.ts`、`src/lib/engine/schema.ts`（`Choice`）、`src/contracts/ai.ts`、`src/server/ai/port.ts`、`src/server/ai/mock.ts`、`src/server/ai/llm.ts`、`src/server/simulation/prompts.ts`、`scripts/try-simulation.mts`、`src/lib/api/client.test.ts`・`src/contracts/contracts.test.ts`（選択肢の固定データに `intent`）
- Test: `src/lib/engine/action-schema.test.ts`（新規）、`src/lib/engine/engine.test.ts`、`src/server/ai/json-schema.test.ts`、`src/server/ai/mock.test.ts`、`src/server/simulation/prompts.test.ts`
- Regenerate: `docs/openapi.json`

**Interfaces:**
- Consumes: Task 2〜5
- Produces（スキーマ）：
  - `buildActionIntentSchema(state: WorldState)`：`targetCharacterId` は実在する人物のIDか null、`factId` は **主人公が知っている** 事実のIDか null
  - `buildChoicesOutputSchema(state: WorldState)`：各選択肢の `intent` を `buildActionIntentSchema(state)` で絞った `ChoicesOutput`（実機の `proposeChoices` はこれで生成する）
  - `buildSimulationOutputSchema(state, persona, options?: { seed?: WorldEventSeed; maxCandidates?: number })`：`seed` があれば、`category` はタネのカテゴリだけ、**関わる人物・知識の条件・効果の対象の人物（`reveal_fact`・`add_fact`・`add_memory`・`relationship_change`・`change_trust`・`change_bond`）はタネの人物だけ**、`resolve_thread` はタネの伏線だけ、候補は1〜`maxCandidates`（既定2）件。`seed` が無ければ今と同じ（最大6件）。どちらでも数値を変える効果を含める
  - `validateCandidate(state, persona, candidate, options?: { seed?: WorldEventSeed })`：`seed` があれば、上と同じ人物の制約を検証する（`code: "OUT_OF_SEED"`）。決断が必要なのに問いが無い候補は `code: "DECISION_QUESTION_MISSING"`
  - `EventCandidate` に `decisionQuestion: z.string().min(1).max(200).nullable()`（決断が必要な候補だけ値を持つ。設計書 6.6）。`SimulationOutput` と `buildSimulationOutputSchema` にも含める
  - `buildInterpretationSchema(state: WorldState)`：`{ intent: buildActionIntentSchema(state), feasible: boolean }`
  - `Choice.intent: ActionIntent`（必須）、`ai.ts` に `ActionInterpretationOutput = ActionInterpretation`
- Produces（`WorldLineAi`）：
  - 追加 `interpretAction(input: { persona: UserPersona; state: WorldState; text: string; signal?: AbortSignal }): Promise<ActionInterpretation>`
  - 変更 `proposeEvents(input: { persona; state; seed: WorldEventSeed; at: string; action: { intent: ActionIntent; level: OutcomeLevel; eventId: string }; signal? }): Promise<SimulationOutput>`（`state` は出来事の日まで進めた状態、`at` は出来事の日。設計書 6.6）
  - 変更 `narrateTurn(input: { persona; before: WorldState; after: WorldState; action: { intent: ActionIntent; outcome: ActionOutcome }; worldEvent: EventCandidate | null; elapsedDays: number; choiceTaken: ChoiceTakenValue; respondedDecision: PendingDecision | null; signal? }): AsyncIterable<string>`（`respondedDecision` は、前のターンで保留になっていた決断。行動がそれへの応答か、見送りかを描写する）
  - 変更 `proposeChoices`：戻り値の各選択肢に `intent`。`state.pendingDecision` があれば、それに答える選択肢にする
  - `prompts.ts`：`buildInterpretActionPrompt`・`buildWorldEventPrompt`（今の `buildSimulationPrompt` を置き換える）・`buildNarrationPrompt`・`buildChoicesPrompt`。どれも字下げなしのJSONで、**その呼び出しに必要な人物・事実・伏線だけ** を入れる。システムプロンプトは状態によらず同じ。`interpretAction` のシステムプロンプトに「`feasible` は世界のルールに反するかだけで決め、成功しそうかは考えない」と書く
  - `llm.ts`：`interpretAction`・`proposeEvents`・`proposeChoices` は `generateStructured`（スキーマは上の動的なもの）、`narrateTurn` は `streamText`
  - `scripts/try-simulation.mts`：`chooseWorldEventSeed` でタネを作り、新しい `proposeEvents` を呼ぶ
- [ ] **Step 1: 失敗するテストを書く**
  - `action-schema.test.ts`：`実在しない人物ID・主人公が知らない事実IDは受け付けない、null は受け付ける`、`buildChoicesOutputSchema：intent の無い選択肢・使えないIDの intent は受け付けない`
  - `engine.test.ts`：`seed があると、別のカテゴリ・3件以上の候補・タネ以外の人物を対象にした効果や知識の条件を受け付けない`、`validateCandidate(seed つき)：タネ以外の人物への change_trust は OUT_OF_SEED`
  - `json-schema.test.ts`：`seed つきのスキーマ・行動の形・選択肢のスキーマを strict に変換しても、使えない記述が残らない`
  - `engine.test.ts`：`決断が必要なのに decisionQuestion が null の候補は DECISION_QUESTION_MISSING`
  - `mock.test.ts`：`interpretAction の出力は buildInterpretationSchema を通り、intent は validateIntent に問題なし`、`ルールに反する自由入力（mock では「100秒止める」）は feasible=false`、`proposeEvents の決断が必要な候補は decisionQuestion を持つ`、`世界にいない相手（「隣の席の人に話しかける」）は targetCharacterId=null・kind=other`、`proposeEvents（タネつき）の出力は、タネで絞ったスキーマと validateCandidate(seed つき) を通る`、`proposeChoices の出力は buildChoicesOutputSchema を通る。pendingDecision があれば、選択肢の文がその問いに触れる`
  - `prompts.test.ts`：`buildWorldEventPrompt：タネの人物は含み、関係のない人物の詳細は含まない`、`buildWorldEventPrompt のシステム部分に「タイトルと要約は、その場面で描写される内容だけを書き、まだ明かさない秘密は add_fact と open_thread にだけ書く」が入っている`（設計書 11章の公開方針）、`どのプロンプトにも本人が否定した人物像を含まない`、`buildNarrationPrompt：成否と経過日数を含む`、`buildNarrationPrompt：未公開の材料を含まない（伏線の説明・登場人物の knownFactIds・目的・記憶・世界の出来事の add_fact／open_thread の中身。世界の出来事はタイトルと要約だけ）`（設計書 11章の受け入れ条件）、`システム部分は状態によらず同じ`
- [ ] **Step 2:** `npx vitest run src/lib/engine src/server` → FAIL
- [ ] **Step 3:** 実装する
- [ ] **Step 4:** `npm run openapi && npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(ai): 行動の読み替え・タネつきの出来事・新しい描写と選択肢を実装する`

### Task 7: 1ターンの組み立て（runTurn）とストリームの契約

**Files:**
- Create: `src/server/simulation/turn.ts`
- Modify: `src/contracts/schemas.ts`（`TurnStreamEvent`・`WorldNodeSummary.eventTitle` の説明）、`docs/api.md`（ストリームの順序）
- Test: `src/server/simulation/turn.test.ts`（新規、`new MockWorldLineAi(0)`）、`src/lib/api/client.test.ts`（`action_resolved` を含むストリーム）
- Regenerate: `docs/openapi.json`

**Interfaces:**
- Consumes: Task 1〜6 のすべて
- Produces：
  - `TurnStreamEvent` に `{ type: "action_resolved", action: { summary: string; level: OutcomeLevel } }` を追加。順序の説明を「queued → simulating → action_resolved → event_selected（世界の出来事が起きたときだけ）→ narrative_delta（複数回）→ done」に変える
  - `WorldNodeSummary.eventTitle` の説明：「世界の出来事があればそのタイトル、なければ行動の要約。最初のターンはnull」
  - `TurnProgress = Extract<z.infer<typeof TurnStreamEvent>, { type: "action_resolved" | "event_selected" | "narrative_delta" }>`（**APIのストリームと同じ形**。そのまま送って契約の検証を通る）
  - `TurnInput = { ai: WorldLineAi; persona: UserPersona; state: WorldState; action: z.infer<typeof AdvanceRequest>["action"]; choices: Choice[]; timeSkip: TimeSkip; rng: Rng; worldEvent?: "auto" | "always" | "never"; signal?: AbortSignal }`（`worldEvent` は確認用。既定 `"auto"`）
  - `TurnResult = { state: WorldState; narrative: string; choices: Choice[]; choiceTaken: ChoiceTakenValue; eventTitle: string; outcome: OutcomeLevel; elapsedDays: number }`
  - `runTurn(input: TurnInput): AsyncGenerator<TurnProgress, TurnResult>`。説明コメントに「API実装は `for await` ではなく `next()` で最後まで読み、`TurnResult` を保存してから `done` を送る」と書く

`runTurn` の順序（設計書 5章・6.6・6.7）：
1. 行動の形：選択肢なら、その `intent` を `validateIntent(intent, state)` で検証し、通れば使う（`feasible` は渡さない）。通らなければ、選択肢の文を `interpretAction` で読み替える。自由入力なら `interpretAction` し、`intent` が `validateIntent` に通らなければ相手・事実を null にして種類を `other` にする。`feasible` は読み替えの結果のものを使う
2. 前のターンの `pendingDecision` を `respondedDecision` として取り出し、状態からは消す
3. `resolveAction` → `applyAction`（`respondedDecision` があれば、行動の記録の `causeEventIds` にその出来事のIDを入れる）、`action_resolved` を送る
4. 日数を `skipDays` で出す。世界の出来事を起こすか決める（`worldEvent` が `"always"`/`"never"` ならそれに従い、`"auto"` なら `shouldTriggerWorldEvent`）
5. 起こすなら：`chooseWorldEventSeed` → `pickEventDay` → `advanceTime`（出来事の日までの日数）→ **状態の日付を出来事の日にする** → `proposeEvents`（`at` は出来事の日）→ `validateCandidate(seed つき)` → `selectEvent`
   - **AIのエラーはそのまま投げてターン全体を失敗にする**
   - 候補がすべて検証で落ちたら、世界の出来事なしとして残りの日数を `advanceTime`
   - 通ったら、出来事の効果をすべて `applyEffects`・`appendEvent`（日付は出来事の日）し、`event_selected` を送る。決断が必要なら `pendingDecision = { eventId, question: decisionQuestion }` を設定し、経過日数は出来事の日まで。要らなければ残りの日数を `advanceTime`
6. 起こさないなら：全日数を `advanceTime`
7. ターンを1進め、日付を「開始日＋経過日数」にする
8. `narrateTurn`（`respondedDecision` を渡す）の文章を `narrative_delta` で送る
9. `proposeChoices` で次の選択肢を作り（`pendingDecision` があれば、それに答える選択肢）、`TurnResult` を返す

- [ ] **Step 1: 失敗するテストを書く**（`turn.test.ts`）
  - `途中経過はすべて TurnStreamEvent のスキーマを通る`
  - `選択肢から進めると interpretAction を呼ばない。自由入力なら1回呼ぶ`
  - `使えなくなった選択肢（相手がいない intent）なら、その文を interpretAction で読み替える`
  - `主人公が知らない事実を打ち明ける自由入力でも、落ちずに相手・事実なしの other として進む`
  - `1ターンのAIの呼び出し：narrateTurn・proposeChoices は1回、proposeEvents は0か1回（1年進めても同じ）`
  - `順序：action_resolved →（event_selected）→ narrative_delta… の順`
  - `worldEvent: "never" なら proposeEvents を呼ばず、全日数が経過する。"always" なら1回呼ぶ`
  - `時間は日付の順：出来事の効果は、出来事の日までの経過のあとに適用される`（出来事の日より後の回復が、出来事の効果にかからないこと。決断不要のとき、残りの経過は出来事のあとにかかること）
  - `proposeEvents に渡す状態の日付と at は、開始日ではなく出来事の日`
  - `決断が必要な出来事なら、経過日数は出来事の日まで、pendingDecision の question は候補の decisionQuestion、次の選択肢はその問いに触れる`
  - `次のターン：pendingDecision は消え、行動の記録の causeEventIds に決断の出来事が入り、narrateTurn に respondedDecision が渡る`（決断と関係のない行動でも同じ）
  - `選択肢から選んだ行動は、feasible によらず抽選される`（偽の ai の interpretAction が呼ばれないこと）
  - `TurnResult の outcome は行動の記録の outcome と同じ。elapsedDays は実際に経過した日数`
  - `世界の出来事の候補がすべて検証で落ちたら、世界の出来事なしでターンが進む`（候補を返すだけの偽の ai）
  - `proposeEvents が AI_BUSY を投げたら、runTurn も AiError(AI_BUSY) で失敗する`
  - `結果の状態は WorldState のスキーマを通り、数値は0〜100の整数`
  - `mock で30ターン続けても失敗せず、登録した人が世界の出来事に1回以上登場する`
  - `eventTitle：世界の出来事があればそのタイトル、なければ行動の要約`
  - `runTurn は persona を変更しない`（呼ぶ前に `structuredClone` した値と等しい）
  - `client.test.ts`：`action_resolved を含むストリーム、世界の出来事なしのストリームを、streamApi が検証して返す`
- [ ] **Step 2:** `npx vitest run src/server/simulation/turn.test.ts src/lib/api/client.test.ts` → FAIL
- [ ] **Step 3:** 実装する。`docs/api.md` のストリームの説明を新しい順序にする
- [ ] **Step 4:** `npm run openapi && npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(simulation): 行動・時間・世界の出来事・描写を1ターンにまとめる`

### Task 8: 実機での確認スクリプトと文書

**Files:**
- Create: `scripts/try-turn.mts`
- Modify: `package.json`（`"try:turn": "tsx --conditions=react-server --tsconfig tsconfig.json scripts/try-turn.mts"`）、`docs/architecture.md`（「1ターンの流れ」を設計書5章の流れに）、`AGENTS.md`（コマンド表に `npm run try:turn`）、`docs/setup.md`（計測結果）、設計書（状態を「実装済み」に）

**Interfaces:**
- Consumes: Task 7 の `runTurn`
- Produces：`npm run try:turn -- <ケース> [回数]`
  - ケース `normal`：選択肢（`sampleState` から作った最初の選択肢）で進め、`worldEvent: "never"`
  - ケース `heavy`：自由入力「友人Aに能力のことを打ち明ける」、`worldEvent: "always"`
  - ケース `streak`：`normal` と `heavy` を交互に、間をあけずに続けて何ターン遊べるかを測る。**最初の429で終了し、やり直さない**
  - 表示・記録：AI呼び出しごとの使用量を「1回目」「作り直しを含む合計」「不明（429などで返らなかった）」に分けて記録する（ログの `AI使用量` から）。ほかに、作り直しの回数、429の有無と、ログの利用上限の数字（`要求`）、各呼び出しと1ターン全体の所要時間、成否・世界の出来事の有無・描写の先頭100文字
  - 使用量はログの `AI使用量（呼び出しの種類・n/m回目）` から、呼び出しと試行番号に対応付けて集計する（「不明」の行は使用量不明として数える）
  - `normal`・`heavy` で429になったとき：結果を「失敗」として記録してから、メッセージの秒数だけ待って同じターンを1回やり直す。**待つ秒数が分からない429（`retry-after` が無い）は、やり直さずに記録して終了する**。やり直しの結果は別に記録する（**最初の失敗を隠さない**）。`streak` ではやり直さない。この振る舞いはスクリプトだけで、`gateway.ts` は変えない
  - スクリプトの出力にも、例外をまるごと出さない（コードと自分のメッセージだけ。設計書 8.1）

- [ ] **Step 1:** `try-turn.mts` を書き、`AI_PROVIDER=mock npm run try:turn -- normal 2` と `-- heavy 2` が最後まで進むことを確認する
- [ ] **Step 2:** Groq（`.env` は `AI_REASONING_EFFORT=low`・`AI_STRUCTURED_MAX_TOKENS=2048`）で `normal 3`・`heavy 3`（各ターンの間を65秒あける）と `streak` を実行し、結果を記録する。目安：`normal` は1ターン約2,500〜3,000、`heavy` は約6,000以下（設計書 6.9）。超えたら、どの呼び出しが重いかを記録し、プロンプトに入れる情報を減らす
- [ ] **Step 3:** 文書を更新し、計測結果（ケースごとの使用量・429・続けて遊べたターン数）を `docs/setup.md` の「無料枠について」に書く。LM Studio で同じ2ケースを通す確認は、展示前のリハーサル（人が行う）の手順として `docs/setup.md` の「展示当日にLM Studioへ切り替える」に足す（`npm run try:turn -- normal`・`heavy` を実行し、描写に `<think>` が混ざらないこと）
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(scripts): 1ターンを実機で試す try:turn を追加し、文書を更新する`
