/**
 * APIでやり取りするデータの形（リクエスト・レスポンス）。
 * ドメインの型（src/lib/engine/schema.ts）と同じ項目は、そこから取り込んで二重定義しない。
 * `.meta({ id })` を付けたものは OpenAPI の components/schemas に名前付きで出力される。
 *
 * 文字列の入力は、前後の空白を取り除いてから長さを検証する（.trim()）。この正規化はOpenAPIでは表現できないので、
 * OpenAPI の説明（info.description）にも書いている。
 */
import { z } from "zod";
import {
  Choice as DomainChoice,
  hasUniqueIds,
  EntityId,
  EventCategory,
  PersonaFact as DomainPersonaFact,
  PersonaFactCategory,
  RelationKind as DomainRelationKind,
  RegisteredPerson as DomainRegisteredPerson,
  StoryPreference as DomainStoryPreference,
  UserPersona,
  WorldState as DomainWorldState,
  Character as DomainCharacter,
  Protagonist as DomainProtagonist,
  PendingDecision as DomainPendingDecision,
  Bond as DomainBond,
  EventRecord as DomainEventRecord,
  OutcomeLevel as DomainOutcomeLevel,
  TimeSkip as DomainTimeSkip,
} from "@/lib/engine/schema";
import { ApiErrorBody, ErrorCode } from "./errors";

// ───── 共通 ─────

/** すべてのID（ドメインと同じ制約。AIが作ったIDもそのまま入力に使える） */
export const Id = EntityId;
export const DateTime = z.iso.datetime({ offset: true }).meta({ description: "ISO 8601形式の日時", example: "2026-12-01T12:00:00.000Z" });

// ───── システム ─────

export const HealthResponse = z
  .object({
    aiProvider: z.enum(["groq", "gemini", "openai", "lmstudio", "mock"]).meta({ description: "AI_PROVIDERの設定値" }),
    llm: z
      .enum([
        "READY",
        "MODEL_NOT_LOADED",
        "MODEL_NOT_FOUND",
        "UNAUTHORIZED",
        "UNREACHABLE",
        "INVALID_RESPONSE",
        "INVALID_CONFIGURATION",
        "NOT_USED",
      ])
      .meta({
        description: [
          "LLMの状態（接続とモデルを使えるかだけを見る。実際に生成できることは保証しない）",
          "READY: 設定したモデルを使える / MODEL_NOT_LOADED: モデルはあるが未ロード（lmstudioのみ） / MODEL_NOT_FOUND: モデルが無い",
          "UNAUTHORIZED: APIキーが無効（groq・gemini・openai） / UNREACHABLE: 接続できない / INVALID_RESPONSE: 応答の形が想定外",
          "INVALID_CONFIGURATION: 接続先・APIキー・モデルの設定が不正 / NOT_USED: aiProviderがmock",
        ].join("\n"),
      }),
    configuredModel: z.string().nullable(),
    availableModels: z.array(z.string()).meta({ description: "使えるモデルID（groq・gemini・openaiはモデル一覧、lmstudioはロード済みのモデル）" }),
  })
  .meta({ id: "HealthResponse" });

// ───── 人物像（Persona） ─────

export const StoryPreference = DomainStoryPreference.meta({
  id: "StoryPreference",
  description: "物語の雰囲気（各0〜100）。realism=リアリティ、surprise=意外性、conflict=困難や葛藤の多さ",
});

export const PersonaFact = DomainPersonaFact.extend({ id: Id }).meta({
  id: "PersonaFact",
  description:
    "人物像の1項目。source=user（本人入力）/ai_inference（AIの推測）。status=rejected の項目は本人が否定したもので、物語には使わない",
});

export const RelationKind = DomainRelationKind.meta({
  id: "RelationKind",
  description: "主人公との関係の区分：friend（友人）/ school_work（同じ学校や職場）/ family（家族）/ partner（恋人）/ senior_junior（先輩後輩）/ other（その他）",
});

export const RegisteredPerson = DomainRegisteredPerson.meta({
  id: "RegisteredPerson",
  description: "自分で登録した身近な人。実名ではなく呼び名で登録する。登録の変更は、作成済みの世界線には反映しない",
});

export const Persona = z
  .object({
    ...UserPersona.shape,
    id: Id,
    people: z.array(RegisteredPerson).max(8),
    facts: z.array(PersonaFact),
    storyPreference: StoryPreference,
    createdAt: DateTime,
    updatedAt: DateTime,
  })
  .meta({ id: "Persona", description: "現実のユーザー。ゲーム内の主人公の変化はここに書き戻さない" });

/** 身近な人の入力（作成・更新共通）。呼び名とひとことは前後の空白を除いてから検証する */
const PersonInputFields = {
  nickname: z.string().trim().min(1).max(20).meta({ description: "呼び名（あだ名や「友人A」など。実名は書かない）", example: "タク" }),
  relation: RelationKind,
  note: z.string().trim().max(100).default("").meta({ description: "ひとこと特徴", example: "お調子者" }),
};

/** IDが重複していないこと（身近な人の更新で、同じ人を2回指定しない） */
function hasUniquePersonIds(people: ReadonlyArray<{ id?: string }>): boolean {
  const ids = people.flatMap((p) => (p.id === undefined ? [] : [p.id]));
  return new Set(ids).size === ids.length;
}

const PersonaProfileFields = {
  occupation: z.string().trim().min(1).max(50).meta({ example: "大学生" }),
  interests: z.array(z.string().trim().min(1).max(30)).min(1).max(10).meta({ example: ["ゲーム", "プログラミング"] }),
  values: z.array(z.string().trim().min(1).max(30)).min(1).max(5).meta({ example: ["自由", "仲間"] }),
  dailyLife: z.string().trim().max(500).meta({ example: "授業とチーム開発の課題に追われている" }),
  storyPreference: StoryPreference,
  people: z
    .array(
      z.strictObject({
        id: DomainRegisteredPerson.shape.id.optional().meta({ description: "既存の人を更新するときだけ付ける（無ければ新規）。その人物像に無いIDは CONFLICT" }),
        ...PersonInputFields,
      }),
    )
    .max(8)
    .refine(hasUniquePersonIds, { message: "同じ人（id）が2回指定されています" })
    .meta({
      description:
        "身近な人の一覧（最大8人）。送った一覧で置き換える：省略すると変えない、[] なら全員消す。同じ id を2回送ると VALIDATION_ERROR、その人物像に無い id は CONFLICT",
    }),
};

export const CreatePersonaRequest = z
  .strictObject({
    ...PersonaProfileFields,
    dailyLife: PersonaProfileFields.dailyLife.default(""),
    storyPreference: PersonaProfileFields.storyPreference.default({ realism: 70, surprise: 50, conflict: 40 }),
    people: z
      .array(z.strictObject(PersonInputFields))
      .max(8)
      .default([])
      .meta({ description: "身近な人（最大8人）。呼び名で登録する（実名は書かない）" }),
  })
  .meta({ id: "CreatePersonaRequest" });

export const UpdatePersonaRequest = z
  .strictObject(PersonaProfileFields)
  .partial()
  // 値が undefined の項目はJSONにすると消えるので、数えない（送る前の検証とサーバーの判定をそろえる）
  .refine((v) => Object.values(v).some((value) => value !== undefined), { message: "変更する項目を1つ以上指定してください" })
  .meta({ id: "UpdatePersonaRequest", description: "変更する項目だけを送る（1つ以上）", override: { minProperties: 1 } });

export const CreatePersonaFactRequest = z
  .strictObject({
    category: PersonaFactCategory,
    content: z.string().trim().min(1).max(200),
  })
  .meta({ id: "CreatePersonaFactRequest", description: "本人が追加する項目（source=user, status=confirmed で保存される）" });

export const UpdatePersonaFactRequest = z
  .discriminatedUnion("action", [
    z.strictObject({ action: z.literal("confirm").meta({ description: "「合っている」→ status=confirmed" }) }),
    z.strictObject({ action: z.literal("reject").meta({ description: "「違う」→ status=rejected（以後、物語にも推測にも使わない）" }) }),
    z.strictObject({
      action: z.literal("edit").meta({ description: "「修正する」→ content を書き換え、source=user, status=confirmed にする" }),
      content: z.string().trim().min(1).max(200),
    }),
  ])
  .meta({ id: "UpdatePersonaFactRequest", description: "人物像の項目に対する操作。1回に1つだけ" });

// ───── 世界線の作成 ─────

export const Premise = z.string().trim().min(1).max(200).meta({ example: "明日から10秒間だけ時間を止められるようになる" });

export const WorldRuleDraft = z
  .object({ description: z.string().trim().min(1).max(200) })
  .meta({ id: "WorldRuleDraft", example: { description: "時間停止は最大10秒、1日3回まで" } });

export const SetupQuestion = z
  .object({
    id: Id,
    text: z.string().min(1).max(200).meta({ example: "働かなくても生活できるとしたら、今の生活を続けたい？" }),
    options: z.array(z.string().min(1).max(100)).min(2).max(5),
    allowFreeText: z.boolean(),
  })
  .meta({ id: "SetupQuestion", description: "選んだ世界線に合わせてAIが作る質問（第2段階）" });

export const CreateWorldSetupRequest = z
  .strictObject({ personaId: Id, premise: Premise })
  .meta({ id: "CreateWorldSetupRequest" });

export const WorldSetupProposal = z
  .object({
    title: z.string().min(1).max(50).meta({ example: "10秒の猶予" }),
    premise: Premise,
    rules: z.array(WorldRuleDraft).min(1).max(10),
    questions: z.array(SetupQuestion).max(3),
  })
  .meta({
    id: "WorldSetupProposal",
    description: "AIが提案する世界線の初期設定。保存はされない。ユーザーが編集したうえで POST /api/worlds に送る（title・rules はそのまま送れる）",
  });

export const SetupAnswer = z
  .object({
    questionText: z.string().trim().min(1).max(200),
    answer: z.string().trim().min(1).max(200),
  })
  .meta({ id: "SetupAnswer", description: "回答は人物像の項目（source=user, status=confirmed）として保存される。回答しない質問は送らない" });

export const CreateWorldRequest = z
  .strictObject({
    personaId: Id,
    title: z.string().trim().min(1).max(50),
    premise: Premise,
    rules: z.array(WorldRuleDraft).min(1).max(10),
    answers: z.array(SetupAnswer).max(5).default([]),
  })
  .meta({ id: "CreateWorldRequest", description: "ルールは作成後に変更できない（AIも途中で変えられない）" });

// ───── 世界線とターン ─────

/** 内部の世界の状態（サーバーとDBの中だけで使う。APIでは返さない） */
export const WorldState = DomainWorldState;

export const OutcomeLevel = DomainOutcomeLevel.meta({ id: "OutcomeLevel", description: "行動の結果：success（成功）/ partial（一部成功）/ failure（失敗）" });

/**
 * プレイヤーに返す世界の状態（設計書 11章）。プレイヤーは「観測者」として、描写された場面はすべて見られる。
 * 隠すのは、まだ描写されていない内部の材料だけ：伏線（threads）・事実の一覧（facts）・登場人物が知っている事実のID・目的・記憶。
 */
export const PublicWorldState = z
  .object({
    turn: DomainWorldState.shape.turn,
    currentDate: DomainWorldState.shape.currentDate,
    premise: DomainWorldState.shape.premise,
    protagonist: DomainProtagonist,
    rules: DomainWorldState.shape.rules,
    characters: z.array(DomainCharacter.omit({ knownFactIds: true, goals: true, memories: true })),
    bonds: z.array(DomainBond).meta({
      description: "登場人物どうしの親しさ（characterIds は実在する2人のID。辞書順で小さい方が先）",
      example: [{ characterIds: ["npc-a", "p-p-1"], closeness: 60 }],
    }),
    eventHistory: z.array(DomainEventRecord.extend({ outcome: OutcomeLevel.nullable() })),
    pendingDecision: DomainPendingDecision.nullable().meta({ description: "決断が必要な出来事で時間が止まったとき、何への決断か。次の選択肢はこれに答える" }),
  })
  .meta({
    id: "PublicWorldState",
    description:
      "プレイヤーに見せる世界の状態（主人公の数値・登場人物と信頼・親しさ・出来事の履歴と成否・保留中の決断）。内部の材料（伏線・事実の一覧・登場人物の知識・目的・記憶）は含まない",
  });

/**
 * プレイヤーに返す選択肢。行動の形（intent）はサーバーの中だけで使うので含めない
 * （画面が送るのは choiceId だけ。サーバーは保存してある選択肢の intent を使う）
 */
export const Choice = DomainChoice.omit({ intent: true }).meta({
  id: "Choice",
  description:
    "次の行動の選択肢。id は AdvanceRequest.action.choiceId にそのまま渡せる。kind=persona_aligned（自分らしい）/unexpected（意外）",
});

/** 1ターンの選択肢（2〜4件、IDは重複しない）。公開用（intent なし） */
export const ChoiceList = z.array(Choice).min(2).max(4).refine(hasUniqueIds, { message: "選択肢のIDが重複しています" });

export const ChoiceTaken = z
  .discriminatedUnion("type", [
    // 応答なので、余分な項目は取り除いて受け付ける（リクエストと違い厳格にしない）
    z.object({ type: z.literal("choice"), choiceId: Id, label: z.string() }),
    z.object({ type: z.literal("free_text"), text: z.string() }),
  ])
  .meta({ id: "ChoiceTaken", description: "このターンに至るためにプレイヤーが取った行動" });

export const TimeSkip = DomainTimeSkip.meta({ id: "TimeSkip", description: "次のターンまでに進める時間の目安。重要な決断が必要になったら途中で止まる" });

export const WorldNode = z
  .object({
    id: Id,
    worldId: Id,
    parentId: Id.nullable().meta({ description: "最初のターンはnull" }),
    turn: z.number().int().min(0),
    state: PublicWorldState,
    narrative: z.string().meta({ description: "このターンの物語（最初のターンは導入文）" }),
    choices: ChoiceList.meta({ description: "次の行動の選択肢（2〜4件、IDは重複しない）" }),
    choiceTaken: ChoiceTaken.nullable(),
    createdAt: DateTime,
  })
  .meta({ id: "WorldNode", description: "世界線の1ターン。parentIdをたどると分岐の木になる。古いターンから進めると別の世界線に分岐する" });

export const WorldNodeSummary = z
  .object({
    id: Id,
    parentId: Id.nullable(),
    turn: z.number().int().min(0),
    currentDate: z.string().meta({ description: "ゲーム内の日時（ISO 8601）" }),
    eventTitle: z.string().nullable().meta({ description: "このターンで起きた世界の出来事のタイトル。無ければ行動の要約。最初のターンはnull" }),
    choiceTaken: ChoiceTaken.nullable(),
    createdAt: DateTime,
  })
  .meta({ id: "WorldNodeSummary", description: "世界線マップ（分岐の木）表示用の要約" });

export const WorldSummary = z
  .object({
    id: Id,
    title: z.string(),
    premise: z.string(),
    nodeCount: z.number().int().min(1),
    latestNodeId: Id.meta({ description: "最後に作られたターン" }),
    createdAt: DateTime,
    updatedAt: DateTime,
  })
  .meta({ id: "WorldSummary" });

export const WorldListResponse = z.object({ worlds: z.array(WorldSummary) }).meta({ id: "WorldListResponse" });

export const WorldDetail = z
  .object({
    id: Id,
    personaId: Id,
    title: z.string(),
    premise: z.string(),
    rootNodeId: Id,
    nodes: z.array(WorldNodeSummary).meta({ description: "この世界線のすべてのターン（turnの昇順）" }),
    createdAt: DateTime,
    updatedAt: DateTime,
  })
  .meta({ id: "WorldDetail" });

export const AdvanceRequest = z
  .strictObject({
    requestId: z.uuid().meta({
      description:
        "画面が作る一意なID（UUID）。照合のキーは「世界線・進める元のターン・requestId」の組。同じ組の再送は、(1) 処理中なら 409 REQUEST_IN_PROGRESS（再試行してよい）、(2) 保存済みで内容（action と timeSkip。timeSkip の省略は \"day\" と同じとみなす）も同じなら、既存のターンを done だけのストリームで返す、(3) 保存済みで内容が違えば 409 CONFLICT。失敗・切断で保存されなかった場合は、同じ requestId で再試行してよい。分岐させるときは新しい requestId を使う",
    }),
    action: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("choice"), choiceId: Id.meta({ description: "進める元のターンの choices に含まれるID" }) }),
      z.strictObject({ type: z.literal("free_text"), text: z.string().trim().min(1).max(200) }),
    ]),
    timeSkip: TimeSkip.default("day"),
  })
  .meta({ id: "AdvanceRequest" });

export const TurnStreamEvent = z
  .discriminatedUnion("type", [
    z.object({ type: z.literal("queued"), position: z.number().int().min(1).meta({ description: "自分の前に待っている数+1" }) }),
    z.object({ type: z.literal("simulating") }),
    z.object({
      type: z.literal("action_resolved"),
      action: z.object({ summary: z.string(), level: OutcomeLevel }).meta({
        description: "プレイヤーの行動の結果。成否はプログラムが数値から抽選で決める（例外：世界のルールに反する自由入力は、抽選せずに failure）",
      }),
    }),
    z.object({
      type: z.literal("event_selected"),
      event: z.object({ id: Id, title: z.string(), category: EventCategory }),
    }),
    z.object({ type: z.literal("narrative_delta"), text: z.string().meta({ description: "物語の続き（順に連結して表示する）" }) }),
    z.object({ type: z.literal("done"), node: WorldNode.meta({ description: "このリクエストのターン。通常は新しく作ったターン。保存済みの requestId の再送では、既存のターン" }) }),
    z.object({
      type: z.literal("error"),
      // 入力不正・対象なし・選択肢不在・再送の内容不一致・処理中は、ストリームを始める前のJSONでだけ返す
      // （endpoints.advanceWorldNode の preStreamOnlyErrors と同じ一覧。テストで一致を確かめる）。同意の照合（CONSENT_REQUIRED）も始める前だけ
      error: ApiErrorBody.extend({ code: ErrorCode.exclude(["VALIDATION_ERROR", "NOT_FOUND", "CONFLICT", "REQUEST_IN_PROGRESS", "CONSENT_REQUIRED"]) }).meta({
        id: "StreamErrorBody",
        description: "ストリームの途中のエラー。AIのエラー（AI_BUSY など）と INTERNAL_ERROR だけ",
      }),
    }),
  ])
  .meta({
    id: "TurnStreamEvent",
    description: [
      "Server-Sent Eventsの各 `data:` 行のJSON（本文全体ではなく、1イベント分）。届く順序：",
      "queued（待ちがある場合のみ）→ simulating → action_resolved → event_selected（世界の出来事が起きたときだけ）→ narrative_delta（複数回）→ done",
      "保存済みの requestId の再送では、ほかのイベントは無く done だけが届く。",
      "ストリームは必ず done か error で終わる。どちらも届かずに切れた場合は通信が途切れたものとして扱う。",
    ].join("\n"),
  });
