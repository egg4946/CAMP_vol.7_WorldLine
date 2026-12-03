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
  ChoiceList as DomainChoiceList,
  EntityId,
  EventCategory,
  PersonaFact as DomainPersonaFact,
  PersonaFactCategory,
  StoryPreference as DomainStoryPreference,
  UserPersona,
  WorldState as DomainWorldState,
} from "@/lib/engine/schema";
import { ApiErrorBody } from "./errors";

// ───── 共通 ─────

/** すべてのID（ドメインと同じ制約。AIが作ったIDもそのまま入力に使える） */
export const Id = EntityId;
export const DateTime = z.iso.datetime({ offset: true }).meta({ description: "ISO 8601形式の日時", example: "2026-12-01T12:00:00.000Z" });

// ───── システム ─────

export const HealthResponse = z
  .object({
    aiProvider: z.enum(["groq", "lmstudio", "mock"]).meta({ description: "AI_PROVIDERの設定値" }),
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
          "UNAUTHORIZED: APIキーが無効（groqのみ） / UNREACHABLE: 接続できない / INVALID_RESPONSE: 応答の形が想定外",
          "INVALID_CONFIGURATION: 接続先・APIキー・モデルの設定が不正 / NOT_USED: aiProviderがmock",
        ].join("\n"),
      }),
    configuredModel: z.string().nullable(),
    availableModels: z.array(z.string()).meta({ description: "使えるモデルID（groqはモデル一覧、lmstudioはロード済みのモデル）" }),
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

export const Persona = z
  .object({
    ...UserPersona.shape,
    id: Id,
    facts: z.array(PersonaFact),
    storyPreference: StoryPreference,
    createdAt: DateTime,
    updatedAt: DateTime,
  })
  .meta({ id: "Persona", description: "現実のユーザー。ゲーム内の主人公の変化はここに書き戻さない" });

const PersonaProfileFields = {
  occupation: z.string().trim().min(1).max(50).meta({ example: "大学生" }),
  interests: z.array(z.string().trim().min(1).max(30)).min(1).max(10).meta({ example: ["ゲーム", "プログラミング"] }),
  values: z.array(z.string().trim().min(1).max(30)).min(1).max(5).meta({ example: ["自由", "仲間"] }),
  dailyLife: z.string().trim().max(500).meta({ example: "授業とチーム開発の課題に追われている" }),
  storyPreference: StoryPreference,
};

export const CreatePersonaRequest = z
  .strictObject({
    ...PersonaProfileFields,
    dailyLife: PersonaProfileFields.dailyLife.default(""),
    storyPreference: PersonaProfileFields.storyPreference.default({ realism: 70, surprise: 50, conflict: 40 }),
  })
  .meta({ id: "CreatePersonaRequest" });

export const UpdatePersonaRequest = z
  .strictObject(PersonaProfileFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "変更する項目を1つ以上指定してください" })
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

export const WorldState = DomainWorldState.meta({
  id: "WorldState",
  description: "その時点の世界の状態のスナップショット（ゲーム内の主人公・登場人物・事実・出来事の履歴・伏線）",
});

export const Choice = DomainChoice.meta({
  id: "Choice",
  description:
    "次の行動の選択肢。id は AdvanceRequest.action.choiceId にそのまま渡せる。kind=persona_aligned（自分らしい）/unexpected（意外）",
});

/** 1ターンの選択肢（2〜4件、IDは重複しない） */
export const ChoiceList = DomainChoiceList;

export const ChoiceTaken = z
  .discriminatedUnion("type", [
    z.strictObject({ type: z.literal("choice"), choiceId: Id, label: z.string() }),
    z.object({ type: z.literal("free_text"), text: z.string() }),
  ])
  .meta({ id: "ChoiceTaken", description: "このターンに至るためにプレイヤーが取った行動" });

export const TimeSkip = z
  .enum(["hours", "day", "week", "month", "year"])
  .meta({ id: "TimeSkip", description: "次のターンまでに進める時間の目安。重要な決断が必要になったら途中で止まる" });

export const WorldNode = z
  .object({
    id: Id,
    worldId: Id,
    parentId: Id.nullable().meta({ description: "最初のターンはnull" }),
    turn: z.number().int().min(0),
    state: WorldState,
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
    eventTitle: z.string().nullable().meta({ description: "このターンで起きた出来事。最初のターンはnull" }),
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
      type: z.literal("event_selected"),
      event: z.object({ id: Id, title: z.string(), category: EventCategory }),
    }),
    z.object({ type: z.literal("narrative_delta"), text: z.string().meta({ description: "物語の続き（順に連結して表示する）" }) }),
    z.object({ type: z.literal("done"), node: WorldNode.meta({ description: "新しく作られたターン" }) }),
    z.object({ type: z.literal("error"), error: ApiErrorBody }),
  ])
  .meta({
    id: "TurnStreamEvent",
    description: [
      "Server-Sent Eventsの各 `data:` 行のJSON（本文全体ではなく、1イベント分）。届く順序：",
      "queued（待ちがある場合のみ）→ simulating → event_selected → narrative_delta（複数回）→ done",
      "ストリームは必ず done か error で終わる。どちらも届かずに切れた場合は通信が途切れたものとして扱う。",
    ].join("\n"),
  });
