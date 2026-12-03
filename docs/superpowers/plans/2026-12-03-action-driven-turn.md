# 行動で未来が変わるターン 実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** プレイヤーの行動 → プログラムが数値から確率で結果を決める → 時間を進める → ときどき世界の出来事 → AIが描写、の1ターンを、エンジンとAIの関数として動かす（API・DB・画面は範囲外）。

**Architecture:** 数値・確率・時間・出来事の起こし方はすべて `src/lib/engine` の純粋な関数にする。AIは「自由入力の読み替え」「タネに沿った世界の出来事（1〜2件）」「描写」「選択肢（行動の形つき）」だけを担う。1ターンの組み立ては `src/server/simulation/turn.ts` の `runTurn` が行い、`AI_PROVIDER=mock` と実機のどちらでも動く。

**Tech Stack:** TypeScript / zod 4 / Vitest。新しいライブラリは入れない。

**Spec:** [docs/superpowers/specs/2026-12-03-action-driven-turn-design.md](../specs/2026-12-03-action-driven-turn-design.md)

## Global Constraints

- [AGENTS.md](../../../AGENTS.md) に従う。特に：`src/lib/engine` はLLM・DB・Next.jsに依存しない／AIの出力は必ずスキーマで強制・検証する／何が起きたかを決めるのはプログラム／`AI_PROVIDER=groq・lmstudio・mock` のどれでも動く／`WorldLineAi` に足したメソッドは `mock.ts` にも実装し `mock.test.ts` で確かめる
- 範囲外：`src/app/api/**/route.ts`（`availability` は `planned` のまま）、`prisma/`、画面
- 契約（`src/contracts/` と、契約が使う `src/lib/engine/schema.ts`）を変えたら `npm run openapi` を実行し、`docs/openapi.json` を同じコミットに入れる
- 数値はすべて **0〜100の整数**。範囲外にならないよう、適用するときに必ず丸める
- 身近な人は **呼び名だけ**（実名の欄を作らない）。呼び名は最大20文字、ひとことは最大100文字
- 行動の結果で **新しい** 事実・伏線を増やさない（増えるのは世界の出来事だけ）。行動の結果でAIに状態を変えさせない
- 時間を進めている間にAIを呼ばない。1ターンで描写する世界の出来事は最大1件
- 乱数は `Rng`（`src/lib/engine/scoring.ts` の型）を引数で受け取る。テストでは `seededRng` で固定する
- コメント・エラーメッセージは日本語。`any` を使わない
- 完了の条件：`npm run typecheck` / `npm run lint` / `npm test` がすべて通る

## Review Focus

1. **自由入力に、世界にいない人物や曖昧な相手が出てくる**（「隣の席の人に話しかける」）→ 相手なし・種類「その他」として扱い、落ちない（Task 6 のテストで固定）
2. **成功確率が0や1に張り付く**（数値が極端、慎重／大胆の組み合わせ）→ 「休む」以外は必ず5〜95%の間に収まり、失敗も成功もありうる（Task 3）
3. **何十ターン続けても数値が0〜100を外れない**（大きな変化量が続く、AIが大きな変化を提案する）→ 適用時に丸める（Task 1・Task 7）
4. **身近な人を1人も登録していない人物像** → 初期世界も世界の出来事も、AIが作った人物だけで問題なく動く（Task 2・Task 4）
5. **1年進めて世界の出来事が起きない** → 描写は「この1年」を1回で語り、数値は時間の経過分だけ変わる（ゼロや最大に張り付かない）（Task 4・Task 7）

---

## ファイル構成

| ファイル | 変更 | 責任 |
|---|---|---|
| `src/lib/engine/schema.ts` | 変更 | 数値・身近な人・行動の形・行動の結果・数値を変える効果の型 |
| `src/lib/engine/apply.ts` | 変更 | 効果の適用を「状態を変える」と「ターンを進める」に分ける。数値の丸め |
| `src/lib/engine/validate.ts` | 変更 | 数値を変える効果の検証 |
| `src/lib/engine/relations.ts` | 新規 | 身近な人から登場人物を作る・信頼と親しさの初期値・親しさの読み書き |
| `src/lib/engine/action.ts` | 新規 | 行動の種類→カテゴリ・成功確率・抽選・結果の効果・行動の記録 |
| `src/lib/engine/time.ts` | 新規 | 進める期間・時間の経過による数値の変化 |
| `src/lib/engine/world-events.ts` | 新規 | 世界の出来事を起こすか・いつ・タネ選び |
| `src/lib/engine/simulation-schema.ts` | 変更 | タネで範囲を絞る・数値を変える効果を含める |
| `src/lib/engine/action-schema.ts` | 新規 | 行動の読み替え用のスキーマ（実在IDに絞る） |
| `src/contracts/ai.ts` / `schemas.ts` | 変更 | AI出力（数値なしの登場人物・行動の読み替え・選択肢の行動の形）、人物像の身近な人、ストリームの行動の結果 |
| `src/server/ai/port.ts` / `llm.ts` / `mock.ts` | 変更 | `interpretAction` 追加、`proposeEvents`・`narrateTurn`・`proposeChoices` の入力変更 |
| `src/server/simulation/prompts.ts` | 変更 | 各AI呼び出しのプロンプト |
| `src/server/simulation/turn.ts` | 新規 | 1ターンの組み立て `runTurn` |
| `scripts/try-turn.mts`・`package.json` | 新規・変更 | 実機で数ターン動かし、トークン数を測る |

---

### Task 1: 数値と、数値を変える効果

**Files:**
- Modify: `src/lib/engine/schema.ts`、`src/lib/engine/apply.ts`、`src/lib/engine/validate.ts`、`src/lib/engine/fixtures.ts`、`src/server/ai/mock.ts`（型を満たすため）
- Test: `src/lib/engine/engine.test.ts`
- Regenerate: `docs/openapi.json`

**Interfaces:**
- Produces（`schema.ts`）：
  - `Stat = z.enum(["stamina", "morale", "reputation", "mastery"])`（体力・気力・信用・能力の習熟）
  - `Score100 = z.number().int().min(0).max(100)`
  - `Protagonist` に `stats: z.object({ stamina: Score100, morale: Score100, reputation: Score100, mastery: Score100 })`（キーは `Stat` と同じ4つ）
  - `Character` に `trust: Score100`（主人公への信頼）と `registeredPersonId: EntityId.nullable()`（身近な人から作った人物なら、その人のID）
  - `Bond = z.object({ characterIds: z.tuple([EntityId, EntityId]), closeness: Score100 })`、`WorldState` に `bonds: z.array(Bond)`（ID は辞書順で小さい方を先にする）
  - `WorldEffect` に3種を追加：`{ type: "change_stat", stat: Stat, delta: number }`、`{ type: "change_trust", characterId, delta: number }`、`{ type: "change_bond", characterIds: [EntityId, EntityId], delta: number }`
  - `MAX_EFFECT_DELTA = 15`（1つの効果で動かせる量の上限）
- Produces（`apply.ts`）：
  - `applyEffects(state: WorldState, effects: WorldEffect[], originEventId: string): WorldState`（ターン・日付・履歴は変えない。`open_thread` の `originEventId` にこのIDを使う）
  - `appendEvent(state: WorldState, record: EventRecord): WorldState`
  - `applyEvent` は今と同じ振る舞い（上の2つ＋ターンと日付を進める）を保つ

- [ ] **Step 1: 失敗するテストを書く**（`engine.test.ts` に `describe("数値を変える効果")`）
  - `change_stat は値を足し、0〜100に丸める`：stamina 50 に +10 → 60、95 に +10 → 100、5 に −10 → 0
  - `1つの効果で動く量は MAX_EFFECT_DELTA まで`：+40 → +15 として適用
  - `change_trust は指定した人物だけの信頼を変える`
  - `change_bond は、IDの順番が逆でも同じ組の親しさを変え、組が無ければ初期値40から作る`
  - `applyEffects はターン・日付・履歴を変えない`、`applyEvent は今までどおりターンを1進めて履歴に残す`（既存テストはそのまま通ること）
  - `validateCandidate：存在しない人物の change_trust / change_bond は UNKNOWN_CHARACTER`
- [ ] **Step 2:** `npx vitest run src/lib/engine/engine.test.ts` → FAIL
- [ ] **Step 3:** 実装する。`fixtures.ts` の `sampleState()` に `stats: { stamina: 60, morale: 55, reputation: 50, mastery: 30 }`、各人物に `trust`（友人A 70・先生 50）と `registeredPersonId: null`、`bonds: [{ characterIds: ["npc-a", "npc-prof"], closeness: 40 }]` を足す。`mock.ts` の初期世界にも型を満たす値を入れる（Task 2 で作り直すので仮でよい）。`schema.ts` の `CandidateScores` の上に残っている古いコメント（「LLMによる自己評価」）を消す
- [ ] **Step 4:** `npm run openapi && npm run typecheck && npm test` → PASS
- [ ] **Step 5:** コミット `feat(engine): 主人公の数値・信頼・親しさと、数値を変える効果を追加する`

### Task 2: 身近な人の登録と、初期の関係

**Files:**
- Create: `src/lib/engine/relations.ts`
- Modify: `src/lib/engine/schema.ts`（`UserPersona`）、`src/contracts/schemas.ts`（`CreatePersonaRequest`・`UpdatePersonaRequest`）、`src/contracts/ai.ts`（`InitialWorldOutput`）、`src/server/ai/port.ts`（`createInitialWorld` の説明）、`src/server/ai/mock.ts`、`src/lib/engine/fixtures.ts`
- Test: `src/lib/engine/relations.test.ts`（新規）、`src/server/ai/mock.test.ts`
- Regenerate: `docs/openapi.json`

**Interfaces:**
- Consumes: Task 1 の `Character`・`Bond`・`Protagonist.stats`
- Produces：
  - `RelationKind = z.enum(["friend", "school_work", "family", "partner", "senior_junior", "other"])`
  - `RegisteredPerson = z.object({ id: EntityId, nickname: z.string().min(1).max(20), relation: RelationKind, note: z.string().max(100) })`、`UserPersona` に `people: z.array(RegisteredPerson).max(8)`
  - `CreatePersonaRequest` に `people`（`id` 以外の3欄、最大8人、`default([])`）。`UpdatePersonaRequest` にも同じ欄（任意）。説明文に「実名ではなく呼び名で登録する」と書く
  - `InitialWorldOutput.characters` は **数値なし** の `CharacterDraft`（`Character` から `trust`・`registeredPersonId` を除いたもの、`.min(1).max(5)`）。`InitialWorldOutput.protagonist` は `stats` を除いた `ProtagonistDraft`
  - `relations.ts`：
    - `INITIAL_STATS: Protagonist["stats"]`（すべて50）
    - `charactersFromPeople(people: RegisteredPerson[]): Character[]`（ID は `person-${person.id}`、`name` は呼び名、`role` は関係の区分の日本語名＋ひとこと、`registeredPersonId` は person.id）
    - `initialTrust(relation: RelationKind | null): number`（AIが作った人物は null）
    - `initialBonds(characters: Character[], people: RegisteredPerson[]): Bond[]`（登録した人どうしの全組。同じ区分なら高め）
    - `buildInitialState(draft: InitialWorldOutput, input: { persona: UserPersona; premise: string; rules: WorldRule[]; startDate: string }): WorldState`（登録した人の人物＋AIの人物を合わせ、数値をプログラムの初期値で埋める）
    - `getCloseness(state: WorldState, a: string, b: string): number`（組が無ければ40）
  - `createInitialWorld` の出力の `characters` は、登録した人以外の **追加の** 人物（`port.ts` の説明をそう直す）。今回は `mock.ts` だけをこの形にする（`llm.ts` の `createInitialWorld` は範囲外で未実装のまま）

- [ ] **Step 1: 失敗するテストを書く**（`relations.test.ts`）
  - `charactersFromPeople：呼び名と区分から人物を作り、registeredPersonId を持つ`
  - `initialTrust：恋人・家族・友人は、その他やAIが作った人物（null）より高い`
  - `initialBonds：登録した人どうしの全組を作り、同じ区分の組は違う区分の組より親しい`
  - `buildInitialState：登録した人が全員登場人物になり、数値は0〜100の整数、主人公の数値は INITIAL_STATS`
  - `buildInitialState：身近な人が0人でも、AIの人物だけで状態を作れる`
  - `getCloseness：組が無ければ40、IDの順番によらない`
  - `CreatePersonaRequest：people を省略すると []、呼び名が21文字なら検証エラー`
  - `mock.test.ts`：`createInitialWorld の出力を buildInitialState に通すと、登録した人が全員いて validateCandidate などの既存の検査も通る`
- [ ] **Step 2:** `npx vitest run src/lib/engine/relations.test.ts src/server/ai/mock.test.ts` → FAIL
- [ ] **Step 3:** 実装する。初期値の具体的な数（信頼・親しさの表）は作る人が決めてよい（テストの大小関係を満たすこと）。`samplePersona()` に身近な人を2人（`{ id: "p-1", nickname: "タク", relation: "friend", note: "お調子者" }`、`{ id: "p-2", nickname: "ミナ", relation: "school_work", note: "しっかり者" }`）足す
- [ ] **Step 4:** `npm run openapi && npm run typecheck && npm test` → PASS
- [ ] **Step 5:** コミット `feat(engine): 身近な人の登録と、初期の信頼・親しさを追加する`

### Task 3: 行動の形と、行動の結果

**Files:**
- Create: `src/lib/engine/action.ts`
- Modify: `src/lib/engine/schema.ts`、`src/lib/engine/index.ts`
- Test: `src/lib/engine/action.test.ts`（新規）

**Interfaces:**
- Consumes: Task 1 の `applyEffects`・`appendEvent`・`WorldEffect`、`Rng`
- Produces（`schema.ts`）：
  - `ActionKind = z.enum(["talk", "reveal", "help", "confront", "use_ability", "work", "rest", "other"])`
  - `ActionApproach = z.enum(["careful", "normal", "bold"])`
  - `ActionIntent = z.object({ kind: ActionKind, targetCharacterId: EntityId.nullable(), factId: EntityId.nullable(), approach: ActionApproach, summary: z.string().min(1).max(100), feasible: z.boolean() })`
  - `OutcomeLevel = z.enum(["success", "partial", "failure"])`
  - `ActionOutcome = z.object({ level: OutcomeLevel, chance: z.number(), effects: z.array(WorldEffect) })`
- Produces（`action.ts`）：
  - `actionCategory(kind: ActionKind): EventCategory`（talk・reveal・help・confront → relationship、use_ability → protagonist、work・rest → daily、other → protagonist）
  - `successChance(intent: ActionIntent, state: WorldState): number`
  - `resolveAction(intent: ActionIntent, state: WorldState, rng: Rng): ActionOutcome`
  - `applyAction(state: WorldState, intent: ActionIntent, outcome: ActionOutcome, at: string): { state: WorldState; eventId: string }`（効果を適用し、`EventRecord`（ID は `action-t${state.turn + 1}`、タイトルは要約、カテゴリは `actionCategory`）を履歴に足す。ターンと日付は変えない）

成功確率と結果の効果の考え方（値は作る人が決める）：
- 行動の種類ごとに効く数値を1つ決める（例：talk・confront → 気力、help・work → 体力、use_ability → 習熟、reveal → 気力）。数値が高いほど、相手がいれば相手の信頼が高いほど上がる
- 慎重は確率が上がり変化が小さい、大胆は確率が下がり変化が大きい
- 結果の効果は表で決める（例：成功なら相手の信頼＋、失敗なら−、能力を使えば体力−、休めば体力と気力＋）。`reveal` が成功し `factId` があれば、相手にその事実を知らせる `reveal_fact` を含める

- [ ] **Step 1: 失敗するテストを書く**（`action.test.ts`）
  - `successChance：効く数値が高いほど上がる`、`相手の信頼が高いほど上がる`、`慎重 > ふつう > 大胆`
  - `successChance：rest 以外は、どんな数値の組み合わせでも 0.05〜0.95`（数値0/100・信頼0/100・3つのやり方の全組み合わせ）
  - `successChance：rest は 1`
  - `resolveAction：feasible=false なら必ず failure`
  - `resolveAction：同じシードなら同じ結果、1000回抽選すると成功の割合が successChance に近い（±0.05）`
  - `resolveAction：reveal が成功し factId があれば、相手への reveal_fact を含む。失敗なら含まない`
  - `resolveAction：結果の効果に add_fact・open_thread を含まない（行動の結果で新しい事実や伏線を増やさない）`
  - `applyAction：履歴に action-t3 を足し、カテゴリは actionCategory、ターンと日付は変えない`
- [ ] **Step 2:** `npx vitest run src/lib/engine/action.test.ts` → FAIL
- [ ] **Step 3:** 実装する
- [ ] **Step 4:** `npx vitest run src/lib/engine` → PASS、`npm run typecheck`
- [ ] **Step 5:** コミット `feat(engine): 行動の成功確率と結果を数値から決める`

### Task 4: 時間の経過と、世界の出来事の起こし方

**Files:**
- Create: `src/lib/engine/time.ts`、`src/lib/engine/world-events.ts`
- Modify: `src/lib/engine/index.ts`
- Test: `src/lib/engine/time.test.ts`、`src/lib/engine/world-events.test.ts`（新規）

**Interfaces:**
- Consumes: Task 1・2 の型と `getCloseness`、Task 3 の `OutcomeLevel`、既存の `computeScores` の考え方（`CATEGORY_INTENSITY`・`categoryCounts`）、`Rng`
- Produces（`time.ts`）：
  - `skipDays(skip: TimeSkip): number`（hours → 0.25、day → 1、week → 7、month → 30、year → 365。`TimeSkip` は `src/contracts/schemas.ts` から engine の `schema.ts` に移して再エクスポートする）
  - `addDays(iso: string, days: number): string`
  - `advanceTime(state: WorldState, days: number): WorldState`（数値の小さな変化だけ。日付・ターン・履歴は変えない）
- Produces（`world-events.ts`）：
  - `WorldEventSeed = { category: EventCategory; characterIds: string[]; threadId: string | null; causeEventIds: string[]; withoutProtagonist: boolean }`
  - `shouldTriggerWorldEvent(state: WorldState, input: { days: number; actionLevel: OutcomeLevel; actionKind: ActionKind }, rng: Rng): boolean`
  - `chooseWorldEventSeed(state: WorldState, persona: UserPersona, actionEventId: string, rng: Rng): WorldEventSeed`
  - `pickEventDay(days: number, rng: Rng): number`（進める期間の中の何日目に起きるか。0〜days）

考え方（値は作る人が決める）：
- `advanceTime`：体力・気力は中間の値に少しずつ戻る、長く会わない人との親しさは少し下がる、など。**1年進めても0や100に張り付かない**ように上限を持たせる
- 起きる確率：基本は約1/3。古い未解決の伏線（作られてからのターン数）・長い期間で上がり、行動が `reveal` や `confront` で成功したターンは下がる
- タネ：カテゴリは直近の流れ（テンポ・新鮮さ）に合うものを抽選。人物は登録した人を優先し、登録した人が2人以上いれば一定の確率で「主人公がいない、友人同士の出来事」（`withoutProtagonist: true`、親しさの高い組を選びやすい）。伏線は古い未解決のものを優先。`causeEventIds` にはこのターンの行動の記録を入れる

- [ ] **Step 1: 失敗するテストを書く**
  - `time.test.ts`：`skipDays の値`、`advanceTime は日付・ターン・履歴を変えない`、`365日進めても、すべての数値が 5〜95 に収まる`（初期値0と100の両方から）、`数値は0〜100の整数のまま`
  - `world-events.test.ts`：
    - `shouldTriggerWorldEvent：同じ条件で2000回抽選すると、1日進めたときの割合は0.2〜0.45、1年進めたときはそれより高い`
    - `shouldTriggerWorldEvent：古い未解決の伏線があると、無いときより起きやすい`
    - `shouldTriggerWorldEvent：reveal に成功したターンは、失敗したターンより起きにくい`
    - `chooseWorldEventSeed：登録した人がいれば、選ばれる人物の大半（1000回中7割以上）が登録した人`
    - `chooseWorldEventSeed：登録した人が2人以上いると、withoutProtagonist=true のタネも出る。登録した人が0人なら、AIが作った人物から選ぶ`
    - `chooseWorldEventSeed：causeEventIds に行動の記録のIDを含む`
    - `pickEventDay：0〜days の範囲`
- [ ] **Step 2:** `npx vitest run src/lib/engine/time.test.ts src/lib/engine/world-events.test.ts` → FAIL
- [ ] **Step 3:** 実装する（`TimeSkip` の移動に合わせて `src/contracts/schemas.ts` は engine から import する。形は変えないので openapi.json は変わらないはず。変わったら再生成する）
- [ ] **Step 4:** `npx vitest run src/lib/engine && npm run typecheck` → PASS
- [ ] **Step 5:** コミット `feat(engine): 時間の経過と、世界の出来事を起こす条件・タネを決める`

### Task 5: AIに渡すスキーマ（行動の読み替え・タネつきの出来事・選択肢）

**Files:**
- Create: `src/lib/engine/action-schema.ts`
- Modify: `src/lib/engine/simulation-schema.ts`、`src/lib/engine/schema.ts`（`Choice`）、`src/contracts/ai.ts`
- Test: `src/lib/engine/engine.test.ts`（`buildSimulationOutputSchema` の describe）、`src/lib/engine/action-schema.test.ts`（新規）
- Regenerate: `docs/openapi.json`

**Interfaces:**
- Consumes: Task 3 の `ActionIntent`、Task 4 の `WorldEventSeed`
- Produces：
  - `buildActionIntentSchema(state: WorldState): z.ZodType<ActionIntent>`（`targetCharacterId` は実在する人物のID か null、`factId` は実在する事実のID か null に絞る）
  - `buildSimulationOutputSchema(state, persona, options?: { seed?: WorldEventSeed; maxCandidates?: number })`：`seed` があれば、`category` はタネのカテゴリだけ、`involvedCharacterIds` はタネの人物だけ、`resolve_thread` の対象はタネの伏線だけに絞り、候補は1〜`maxCandidates`（既定2）件。`seed` が無ければ今と同じ（最大6件）。どちらでも、効果に `change_stat`・`change_trust`・`change_bond` を含める（人物IDは実在IDに絞る）
  - `Choice` に `intent: ActionIntent` を追加（`ChoiceList` の検査はそのまま）
  - `ai.ts`：`ActionInterpretationOutput = ActionIntent`（契約としての静的な形）
- [ ] **Step 1: 失敗するテストを書く**
  - `buildActionIntentSchema：実在しない人物IDや事実IDは受け付けない、null は受け付ける`
  - `buildSimulationOutputSchema：seed があると、別のカテゴリ・タネ以外の人物・3件以上の候補を受け付けない`
  - `buildSimulationOutputSchema：change_trust / change_bond の人物IDは実在IDだけ`
  - `toGenerationJsonSchema(..., { strict: true }) に通しても、Groqのstrictで使えない記述が残らない`（`json-schema.test.ts` の既存の検査と同じ語の一覧で、seed つきのスキーマも確かめる）
  - `ChoiceList：intent の無い選択肢は検証エラー`
- [ ] **Step 2:** `npx vitest run src/lib/engine src/server/ai/json-schema.test.ts` → FAIL
- [ ] **Step 3:** 実装する
- [ ] **Step 4:** `npm run openapi && npm run typecheck && npm test` → PASS
- [ ] **Step 5:** コミット `feat(engine): 行動の読み替えとタネつきの出来事のスキーマを追加する`

### Task 6: AIの入口・mock・実機の実装・プロンプト

**Files:**
- Modify: `src/server/ai/port.ts`、`src/server/ai/mock.ts`、`src/server/ai/llm.ts`、`src/server/simulation/prompts.ts`
- Test: `src/server/ai/mock.test.ts`、`src/server/simulation/prompts.test.ts`

**Interfaces:**
- Consumes: Task 2〜5 の型とスキーマ
- Produces（`WorldLineAi` の変更）：
  - 追加 `interpretAction(input: { persona: UserPersona; state: WorldState; text: string; signal?: AbortSignal }): Promise<ActionIntent>`
  - 変更 `proposeEvents(input: { persona; state; seed: WorldEventSeed; action: { intent: ActionIntent; level: OutcomeLevel; eventId: string }; signal? }): Promise<SimulationOutput>`
  - 変更 `narrateTurn(input: { persona; before: WorldState; after: WorldState; action: { intent: ActionIntent; outcome: ActionOutcome }; worldEvent: EventCandidate | null; timeSkip: TimeSkip; choiceTaken: ChoiceTakenValue; signal? }): AsyncIterable<string>`
  - 変更 `proposeChoices` の戻り値の各選択肢に `intent`
  - `prompts.ts`：`buildInterpretActionPrompt(state, persona, text)`、`buildWorldEventPrompt(state, persona, seed, action)`（今の `buildSimulationPrompt` を置き換える）、`buildNarrationPrompt(input)`、`buildChoicesPrompt(state, persona, narrative)`。どれも世界の状態は字下げなしのJSONで、**そのAI呼び出しに必要な人物・事実・伏線だけ** を入れる（行動の相手・タネの人物・関係する伏線）。システムプロンプトは状態によらず同じ文にする
  - `llm.ts`：4つすべてを実装する（`interpretAction`・`proposeEvents`・`proposeChoices` は `generateStructured`、`narrateTurn` は `streamText`）。`inferPersonaFacts`・`proposeWorldSetup`・`createInitialWorld` は今回の範囲外のまま（未実装で残す）
- [ ] **Step 1: 失敗するテストを書く**
  - `mock.test.ts`：`interpretAction：出力が buildActionIntentSchema を通る`、`世界にいない相手（「隣の席の人に話しかける」）は targetCharacterId=null・kind=other`、`proposeEvents（タネつき）：出力がタネで絞ったスキーマと validateCandidate を通る`、`proposeChoices：各選択肢の intent が buildActionIntentSchema を通る`
  - `prompts.test.ts`：`buildWorldEventPrompt：タネの人物は含み、関係のない人物の詳細は含まない`、`本人が否定した人物像を含まない`（今の検査を新しいプロンプトにも）、`buildNarrationPrompt：行動の結果（成功/一部成功/失敗）と時間の経過を含む`、`各プロンプトのシステム部分は状態によらず同じ`
- [ ] **Step 2:** `npx vitest run src/server` → FAIL
- [ ] **Step 3:** 実装する。`mock.ts` は入力に応じた決まった出力を返す（今の書き方に合わせる）
- [ ] **Step 4:** `npm run typecheck && npm test` → PASS
- [ ] **Step 5:** コミット `feat(ai): 行動の読み替え・タネつきの出来事・新しい描写と選択肢を実装する`

### Task 7: 1ターンの組み立て（runTurn）とストリームの契約

**Files:**
- Create: `src/server/simulation/turn.ts`
- Modify: `src/contracts/schemas.ts`（`TurnStreamEvent`・`WorldNodeSummary.eventTitle` の説明）
- Test: `src/server/simulation/turn.test.ts`（新規、`MockWorldLineAi(0)` を使う）
- Regenerate: `docs/openapi.json`

**Interfaces:**
- Consumes: Task 1〜6 のすべて
- Produces：
  - `TurnStreamEvent` に `{ type: "action_resolved", action: { summary: string; level: OutcomeLevel } }` を追加。届く順序の説明を「queued → simulating → action_resolved → event_selected（世界の出来事が起きたときだけ）→ narrative_delta（複数回）→ done」に変える
  - `WorldNodeSummary.eventTitle` の説明を「世界の出来事があればそのタイトル、なければ行動の要約。最初のターンはnull」に変える
  - `type TurnInput = { ai: WorldLineAi; persona: UserPersona; state: WorldState; action: z.infer<typeof AdvanceRequest>["action"]; choices: Choice[]; timeSkip: TimeSkip; rng: Rng; signal?: AbortSignal }`
  - `type TurnProgress = { type: "action_resolved"; summary: string; level: OutcomeLevel } | { type: "event_selected"; event: { id: string; title: string; category: EventCategory } } | { type: "narrative_delta"; text: string }`
  - `type TurnResult = { state: WorldState; narrative: string; choices: Choice[]; choiceTaken: ChoiceTakenValue; eventTitle: string }`
  - `runTurn(input: TurnInput): AsyncGenerator<TurnProgress, TurnResult>`

`runTurn` の順序（設計書 5章・6.11節）：
1. 選択肢なら、その `intent` を使う（AIを呼ばない）。自由入力なら `interpretAction`
2. `resolveAction` → `applyAction`（`action_resolved` を送る）
3. 進める日数を `skipDays` で出す。`shouldTriggerWorldEvent` が真なら、`chooseWorldEventSeed` → `pickEventDay` → `proposeEvents` → `validateCandidate` → `selectEvent`。通った候補が無ければ、世界の出来事なしで進める。あれば `applyEffects`・`appendEvent`（日付は起きた日）し、`event_selected` を送る。その出来事が `requiresPlayerDecision` なら、進める日数を起きた日までにする
4. `advanceTime(state, 日数)`、ターンを1進め、日付を進める
5. `narrateTurn` の文章を `narrative_delta` で送る
6. `proposeChoices` で次の選択肢を作り、`TurnResult` を返す

- [ ] **Step 1: 失敗するテストを書く**（`turn.test.ts`）
  - `選択肢から進めると interpretAction を呼ばない`（`vi.spyOn` で回数を数える）、`自由入力なら1回呼ぶ`
  - `1ターンでAIを呼ぶ回数：narrateTurn・proposeChoices は1回、proposeEvents は0か1回、ほかは呼ばない`（1年進めても同じ）
  - `送るイベントの順序：action_resolved →（event_selected）→ narrative_delta… の順`
  - `ターンは1だけ進み、日付は timeSkip の分（決断が必要な出来事が起きたら、その日まで）進む`
  - `結果の状態は WorldState のスキーマを通り、すべての数値が0〜100の整数`
  - `mock で30ターン続けても失敗せず、数値は0〜100、登録した人が世界の出来事に登場する（30ターン中1回以上）`
  - `世界の出来事の候補がすべて検証で落ちても、世界の出来事なしでターンが進む`（候補を返すだけの偽の ai を使う）
  - `eventTitle：世界の出来事があればそのタイトル、なければ行動の要約`
  - `runTurn は persona を変更しない`（呼ぶ前後で `structuredClone` した値と等しい。現実のユーザーとゲーム内の主人公を混ぜないため）
- [ ] **Step 2:** `npx vitest run src/server/simulation/turn.test.ts` → FAIL
- [ ] **Step 3:** 実装する
- [ ] **Step 4:** `npm run openapi && npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(simulation): 行動・時間・世界の出来事・描写を1ターンにまとめる`

### Task 8: 実機での確認スクリプトと文書

**Files:**
- Create: `scripts/try-turn.mts`
- Modify: `package.json`（`"try:turn": "tsx --conditions=react-server --tsconfig tsconfig.json scripts/try-turn.mts"`）、`scripts/try-simulation.mts`（新しい `proposeEvents` の入力に合わせる。タネは `chooseWorldEventSeed` で作る）、`docs/architecture.md`（「1ターンの流れ」を設計書5章の流れに書き換え）、`AGENTS.md`（コマンド表に `npm run try:turn`）、`docs/superpowers/specs/2026-12-03-action-driven-turn-design.md`（状態を「実装済み」に）

**Interfaces:**
- Consumes: Task 7 の `runTurn`
- Produces：`npm run try:turn [-- ターン数 [自由入力の文]]`：`samplePersona()` と `sampleState()` から、1ターン目は自由入力（引数の文、既定「友人Aに能力のことを打ち明ける」）、2ターン目以降は選択肢の1つ目で進める。各ターンで、行動の結果・世界の出来事の有無・描写の先頭100文字・ログの `AI使用量` を表示する。呼び出しの間で `AI_BUSY` になったら、メッセージの秒数だけ待って同じターンをやり直す（スクリプトだけの振る舞い。アプリの `gateway.ts` は変えない）

- [ ] **Step 1:** `try-turn.mts` を書き、`AI_PROVIDER=mock npm run try:turn -- 5` で5ターン進むことを確認する
- [ ] **Step 2:** `npm run try:turn -- 3`（Groq、`.env` は `AI_REASONING_EFFORT=low`・`AI_STRUCTURED_MAX_TOKENS=2048`）を実行し、1ターンあたりのトークン数（すべての `AI使用量` の合計）を記録する。期待：ふつうのターンで約2,500〜3,000、自由入力＋世界の出来事のターンで約6,000以下（設計書 6.9）。超えたら、どの呼び出しが重いかを記録し、プロンプトに入れる情報を減らす
- [ ] **Step 3:** 文書を更新し、計測結果を `docs/setup.md` の「無料枠について」に1〜2行で書く
- [ ] **Step 4:** `npm run typecheck && npm run lint && npm test` → PASS
- [ ] **Step 5:** コミット `feat(scripts): 1ターンを実機で試す try:turn を追加し、文書を更新する`
