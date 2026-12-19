/**
 * ★ API契約の正本 ★
 * すべてのAPIエンドポイントをここに登録する。ここに無いAPIは作らない。
 *
 * 変更の手順：
 *   1. このファイル（と schemas.ts）を変更する
 *   2. npm run openapi で docs/openapi.json を再生成する（CIが差分を検出する）
 *   3. src/app/<path>/route.ts を route(endpoints.xxx, ...) で実装し、同じPRで availability を "available" にする
 *      （npm test が、契約とroute.tsの対応と、availability と実装の有無の一致を検査する）
 */
import { z } from "zod";
import { defineEndpoint } from "./endpoint";
import {
  AdvanceRequest,
  CreatePersonaFactRequest,
  CreatePersonaRequest,
  CreateWorldRequest,
  CreateWorldSetupRequest,
  HealthResponse,
  Id,
  Persona,
  PersonaFact,
  TurnStreamEvent,
  UpdatePersonaFactRequest,
  UpdatePersonaRequest,
  WorldDetail,
  WorldListResponse,
  WorldNode,
  WorldSetupProposal,
} from "./schemas";

const AI_ERRORS = ["AI_BUSY", "AI_UNAVAILABLE", "AI_TIMEOUT", "AI_INVALID_OUTPUT"] as const;

const PersonaPath = z.object({ personaId: Id });
const PersonaFactPath = z.object({ personaId: Id, factId: Id });
const WorldPath = z.object({ worldId: Id });
const WorldNodePath = z.object({ worldId: Id, nodeId: Id });

export const endpoints = {
  // ───── システム ─────
  getHealth: defineEndpoint({
    id: "getHealth",
    availability: "available",
    player: "none",
    method: "get",
    path: "/api/system/health",
    tag: "System",
    summary: "AIの接続状態を確認する",
    description: "デモ前の確認用。LLMに接続できなくても200で状態を返す。",
    response: { kind: "json", status: 200, schema: HealthResponse, description: "接続状態" },
    errors: [],
  }),

  // ───── 人物像 ─────
  createPersona: defineEndpoint({
    id: "createPersona",
    consent: "required",
    availability: "available",
    player: "issue",
    method: "post",
    path: "/api/personas",
    tag: "Persona",
    summary: "人物像を作る（第1段階：基本プロフィール）",
    description: "プレイヤーを識別するCookieが無ければ発行する。項目（facts）は空で作られる。",
    body: CreatePersonaRequest,
    response: { kind: "json", status: 201, schema: Persona, description: "作成した人物像" },
    errors: [],
  }),
  getCurrentPersona: defineEndpoint({
    id: "getCurrentPersona",
    availability: "available",
    player: "required",
    method: "get",
    path: "/api/personas/current",
    tag: "Persona",
    summary: "自分の最新の人物像を取得する",
    response: { kind: "json", status: 200, schema: Persona, description: "最新の人物像" },
    errors: ["NOT_FOUND"],
  }),
  updatePersona: defineEndpoint({
    id: "updatePersona",
    consent: "required",
    availability: "available",
    player: "required",
    method: "patch",
    path: "/api/personas/{personaId}",
    tag: "Persona",
    summary: "基本プロフィールを変更する",
    params: PersonaPath,
    body: UpdatePersonaRequest,
    response: { kind: "json", status: 200, schema: Persona, description: "変更後の人物像" },
    errors: ["NOT_FOUND", "CONFLICT"],
  }),
  inferPersonaFacts: defineEndpoint({
    id: "inferPersonaFacts",
    consent: "required",
    availability: "available",
    player: "required",
    method: "post",
    path: "/api/personas/{personaId}/inferences",
    tag: "Persona",
    summary: "AIが人物像を推測する（「AIが理解したあなた」）",
    description:
      "基本プロフィールと確認済みの項目から、AIが未確認の項目（source=ai_inference, status=unconfirmed）を追加する。本人が否定した内容は再び推測しない。",
    params: PersonaPath,
    response: { kind: "json", status: 200, schema: Persona, description: "項目を追加した人物像" },
    errors: ["NOT_FOUND", ...AI_ERRORS],
  }),
  createPersonaFact: defineEndpoint({
    id: "createPersonaFact",
    consent: "required",
    availability: "available",
    player: "required",
    method: "post",
    path: "/api/personas/{personaId}/facts",
    tag: "Persona",
    summary: "本人が人物像の項目を追加する",
    params: PersonaPath,
    body: CreatePersonaFactRequest,
    response: { kind: "json", status: 201, schema: PersonaFact, description: "追加した項目" },
    errors: ["NOT_FOUND"],
  }),
  updatePersonaFact: defineEndpoint({
    id: "updatePersonaFact",
    consent: "required",
    availability: "available",
    player: "required",
    method: "patch",
    path: "/api/personas/{personaId}/facts/{factId}",
    tag: "Persona",
    summary: "人物像の項目を確認・否定・修正する",
    params: PersonaFactPath,
    body: UpdatePersonaFactRequest,
    response: { kind: "json", status: 200, schema: PersonaFact, description: "変更後の項目" },
    errors: ["NOT_FOUND"],
  }),

  // ───── 世界線の作成 ─────
  createWorldSetup: defineEndpoint({
    id: "createWorldSetup",
    consent: "required",
    availability: "available",
    player: "required",
    method: "post",
    path: "/api/world-setups",
    tag: "World",
    summary: "世界線の初期設定をAIに提案させる（ルールと第2段階の質問）",
    description: "保存はしない。返したルールと質問をユーザーが編集・回答し、POST /api/worlds に送る。",
    body: CreateWorldSetupRequest,
    response: { kind: "json", status: 200, schema: WorldSetupProposal, description: "提案" },
    errors: ["NOT_FOUND", ...AI_ERRORS],
  }),
  createWorld: defineEndpoint({
    id: "createWorld",
    consent: "required",
    availability: "available",
    player: "required",
    method: "post",
    path: "/api/worlds",
    tag: "World",
    summary: "世界線を作り、最初のターンを生成する",
    description:
      "回答（answers）を人物像の項目として保存し、AIが初期状態（主人公・登場人物・導入文・最初の選択肢）を作る。最初のターンは WorldDetail.rootNodeId。",
    body: CreateWorldRequest,
    response: { kind: "json", status: 201, schema: WorldDetail, description: "作成した世界線" },
    errors: ["NOT_FOUND", ...AI_ERRORS],
  }),
  listWorlds: defineEndpoint({
    id: "listWorlds",
    availability: "available",
    player: "required",
    method: "get",
    path: "/api/worlds",
    tag: "World",
    summary: "自分の世界線の一覧（更新が新しい順）",
    response: { kind: "json", status: 200, schema: WorldListResponse, description: "一覧" },
    errors: [],
  }),
  getWorld: defineEndpoint({
    id: "getWorld",
    availability: "available",
    player: "required",
    method: "get",
    path: "/api/worlds/{worldId}",
    tag: "World",
    summary: "世界線の詳細と、すべてのターンの要約（分岐の木）",
    params: WorldPath,
    response: { kind: "json", status: 200, schema: WorldDetail, description: "詳細" },
    errors: ["NOT_FOUND"],
  }),

  // ───── ターン ─────
  getWorldNode: defineEndpoint({
    id: "getWorldNode",
    availability: "available",
    player: "required",
    method: "get",
    path: "/api/worlds/{worldId}/nodes/{nodeId}",
    tag: "Turn",
    summary: "1ターンの詳細（世界の状態・物語・選択肢）",
    params: WorldNodePath,
    response: { kind: "json", status: 200, schema: WorldNode, description: "ターン" },
    errors: ["NOT_FOUND"],
  }),
  advanceWorldNode: defineEndpoint({
    id: "advanceWorldNode",
    consent: "required",
    availability: "available",
    player: "required",
    method: "post",
    path: "/api/worlds/{worldId}/nodes/{nodeId}/advance",
    tag: "Turn",
    summary: "行動を選んで次のターンへ進める（ストリーミング）",
    description: [
      "指定したターンの子として新しいターンを作る。最新でないターンから進めると、世界線が分岐する。",
      "リクエストの検証や存在確認に失敗した場合は、ストリームを始めずにJSONのエラーを返す。",
      "ストリーム開始後のAIのエラーは、TurnStreamEvent の error として届く。",
    ].join("\n"),
    params: WorldNodePath,
    body: AdvanceRequest,
    response: {
      kind: "sse",
      status: 200,
      schema: TurnStreamEvent,
      terminalEventTypes: ["done", "error"],
      // 入力不正・対象なし・選択肢不在・再送の内容不一致・処理中は、ストリームを始める前のJSONでだけ返す
      preStreamOnlyErrors: ["VALIDATION_ERROR", "NOT_FOUND", "CONFLICT", "REQUEST_IN_PROGRESS"],
      // 通常のターンでは done の前に行動の結果が必ず届く（保存済みの requestId の再送では done だけ）
      requiredBeforeSuccess: { success: "done", eventTypes: ["action_resolved"] },
      description: "text/event-stream。各 data: 行が TurnStreamEvent のJSON。必ず done か error で終わる",
    },
    errors: ["NOT_FOUND", "CONFLICT", "REQUEST_IN_PROGRESS", ...AI_ERRORS],
  }),
} as const;

export type Endpoints = typeof endpoints;
export type EndpointId = keyof Endpoints;
