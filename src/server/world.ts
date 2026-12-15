/**
 * 世界線とターンの保存と取得。API（src/app/api/world-setups・worlds）からだけ使う。
 * 内部の状態（WorldState）はDBとサーバーの中だけで使い、APIでは公開用（PublicWorldState）にして返す。
 * 他のプレイヤーの世界線は「存在しない」として扱う（NOT_FOUND）。
 */
import "server-only";
import { z } from "zod";
import type {
  CreateWorldRequest,
  CreateWorldSetupRequest,
  PublicWorldState,
  WorldDetail,
  WorldListResponse,
  WorldNode,
  WorldNodeSummary,
  WorldSetupProposal,
} from "@/contracts/schemas";
import { ChoiceTaken } from "@/contracts/schemas";
import type { Prisma } from "@/generated/prisma/client";
import { PersonaFactSource, PersonaFactStatus } from "@/generated/prisma/enums";
import { buildInitialWorld } from "@/lib/engine/relations";
import { collapseRepeatedParagraphs, tidyChoiceLabels } from "@/lib/engine/tidy";
import { Choice as StoredChoice, WorldState, type PersonaFact, type UserPersona, type WorldRule } from "@/lib/engine/schema";
import { AiError } from "@/server/ai/errors";
import type { WorldLineAi } from "@/server/ai/port";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/api-error";
import { findOwnedPersona, nextFactTimes, STATUS_TO_DB, toUserPersona } from "@/server/persona";

export type WorldSetupProposalResponse = z.infer<typeof WorldSetupProposal>;
export type WorldDetailResponse = z.infer<typeof WorldDetail>;
export type WorldListResponseBody = z.infer<typeof WorldListResponse>;
export type WorldNodeResponse = z.infer<typeof WorldNode>;
type WorldNodeSummaryResponse = z.infer<typeof WorldNodeSummary>;
type PublicWorldStateResponse = z.infer<typeof PublicWorldState>;
type AiOptions = { ai: WorldLineAi; signal?: AbortSignal };

/** 回答を人物像の項目にするときの区分（画面の固定データ src/lib/screen-api/index.ts の createWorld と同じ） */
const ANSWER_FACT_CATEGORY = "value" as const;

/**
 * 文字列を先頭から length 文字（JavaScript の文字数＝契約の上限と同じ数え方）までにする。
 * 絵文字などの途中で切れたら、その半端な1文字は落とす（そのまま保存すると「�」に化け、同じ内容か比べられなくなる）
 */
export function cutText(text: string, length: number): string {
  return text.slice(0, length).replace(/[\uD800-\uDBFF]$/, "");
}

/**
 * 回答を人物像の項目の内容にする（画面の固定データと同じ書き方）。
 * 質問は80文字・回答は100文字までにして、項目の「修正する」（edit）の上限200文字に収める
 */
export function answerToFactContent(answer: { questionText: string; answer: string }): string {
  return `${cutText(answer.questionText, 80)}：${cutText(answer.answer, 100)}`;
}

/** 回答の全文（AIに渡す形）。保存する項目は answerToFactContent で切り詰めたもの */
function answerFullText(answer: { questionText: string; answer: string }): string {
  return `${answer.questionText}：${answer.answer}`;
}

/** 同じ質問と回答の組は1つにする（切り詰める前の全文で見分ける） */
function uniqueAnswers<T extends { questionText: string; answer: string }>(answers: readonly T[]): T[] {
  const seen = new Set<string>();
  return answers.filter((a) => {
    const key = JSON.stringify([a.questionText, a.answer]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * AIに渡す人物像の項目で、回答の項目（切り詰めた内容）を回答の全文に置き換える。
 * 切り詰めると同じになる回答も、全文が違えば別々に渡す。同じ内容の項目が他にもあれば重ねない。
 * 否定した項目はプロンプトに入らないので、そのままにする
 */
function withFullAnswers(facts: readonly PersonaFact[], answers: readonly { questionText: string; answer: string }[]): PersonaFact[] {
  const fullByContent = new Map<string, string[]>();
  for (const a of answers) {
    const content = answerToFactContent(a);
    fullByContent.set(content, [...(fullByContent.get(content) ?? []), answerFullText(a)]);
  }
  const replaced = new Set<string>();
  return facts.flatMap((f) => {
    const fulls = f.status === "rejected" ? undefined : fullByContent.get(f.content);
    if (fulls === undefined) return [f];
    if (replaced.has(f.content)) return [];
    replaced.add(f.content);
    return fulls.map((content, i) => (i === 0 ? { ...f, content } : { ...f, id: `${f.id}-${i + 1}`, content }));
  });
}

/**
 * 回答の項目を、人物像に既にある項目と突き合わせる。
 * - 同じ内容の確認済みの項目がある → 何もしない（同じ回答で世界線を何度作っても増やさない）
 * - 同じ内容の未確認の項目（AIの推測）がある → 本人が答えたので、その項目を本人の入力・確認済みにする（confirm）
 * - 無い、または否定した項目だけ → 本人の入力・確認済みとして足す（create）。今回あらためて本人が答えたので
 * 同じリクエストの中で同じ内容が重なったら1つにする
 */
export function planAnswerFacts(
  existing: readonly { id: string; content: string; status: PersonaFactStatus }[],
  contents: readonly string[],
): { confirm: string[]; create: string[] } {
  const confirmed = new Set(existing.filter((f) => f.status === PersonaFactStatus.CONFIRMED).map((f) => f.content));
  const unconfirmed = new Map<string, string>();
  for (const f of existing) {
    if (f.status === PersonaFactStatus.UNCONFIRMED && !unconfirmed.has(f.content)) unconfirmed.set(f.content, f.id);
  }
  const confirm: string[] = [];
  const create: string[] = [];
  for (const content of new Set(contents)) {
    if (confirmed.has(content)) continue;
    const id = unconfirmed.get(content);
    if (id === undefined) create.push(content);
    else confirm.push(id);
  }
  return { confirm, create };
}

/** ゲームの開始日時：世界線を作った日の朝9時（日本時間） */
export function gameStartDate(now: Date = new Date()): string {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return `${jst.toISOString().slice(0, 10)}T09:00:00+09:00`;
}

// ───── 世界線の作成 ─────

/** 起こす出来事から、ルールと質問をAIに提案させる（保存しない） */
export async function createWorldSetup(
  playerId: string | null,
  input: z.infer<typeof CreateWorldSetupRequest>,
  options: AiOptions,
): Promise<WorldSetupProposalResponse> {
  const persona = await findOwnedPersona(playerId, input.personaId);
  const output = await options.ai.proposeWorldSetup({ persona: toUserPersona(persona), premise: input.premise, signal: options.signal });
  // 提案はそのまま createWorld に送れる約束なので、createWorld と同じく前後の空白を取り除き、空になったものは使わない。
  // 選択肢は画面が文字そのものでボタンを見分けるので、同じものは1つにする（2つ未満になった質問は出さない）
  const title = output.title.trim();
  const rules = output.rules.map((r) => r.description.trim()).filter((d) => d.length > 0);
  if (title.length === 0 || rules.length === 0) {
    throw new AiError("AI_INVALID_OUTPUT", "AI出力を検証できませんでした。再試行してください。");
  }
  const questions = output.questions.flatMap((q) => {
    const text = q.text.trim();
    const choices = [...new Set(q.options.map((o) => o.trim()).filter((o) => o.length > 0))];
    return text.length > 0 && choices.length >= 2 ? [{ text, options: choices, allowFreeText: q.allowFreeText }] : [];
  });
  return {
    title,
    premise: input.premise,
    rules: rules.map((description) => ({ description })),
    // 回答は質問の文で送られてくる（id は画面で質問を区別するためだけ）
    questions: questions.map((q, i) => ({ id: `q-${i + 1}`, ...q })),
  };
}

/**
 * 世界線を作り、最初のターン（turn 0）を保存する。
 * 回答は人物像の項目（本人の入力・確認済み）として保存し、AIの材料にもする（planAnswerFacts）。
 * AIが失敗したら何も保存しない（回答の項目も保存しない）。
 */
export async function createWorld(
  playerId: string | null,
  input: z.infer<typeof CreateWorldRequest>,
  options: AiOptions,
): Promise<WorldDetailResponse> {
  if (playerId === null) throw new ApiError("NOT_FOUND", "人物像が見つかりません。");
  const persona = await findOwnedPersona(playerId, input.personaId);
  const answers = uniqueAnswers(input.answers);
  const answerContents = answers.map(answerToFactContent);
  // 回答を送った時点で否定済みだった項目（AIには渡らない）と、AIに渡した項目。待つ間に否定された項目を見分けるために覚えておく
  const rejectedAtSend = new Set(persona.facts.filter((f) => f.status === "rejected").map((f) => f.id));
  const passedToAi = new Set(persona.facts.filter((f) => f.status !== "rejected").map((f) => f.id));
  // AIに渡す人物像は、回答を保存したあとの形にしておく（下の保存と同じ突き合わせ。
  // 足す項目のIDは保存前の仮のもの。AIの出力は人物像の項目のIDを使わない）。
  // 回答は切り詰めずに全文を渡す（保存する項目だけを、項目の修正の上限に収めるために切り詰める）
  const plan = planAnswerFacts(
    persona.facts.map((f) => ({ id: f.id, content: f.content, status: STATUS_TO_DB[f.status] })),
    answerContents,
  );
  const answered: UserPersona = {
    ...toUserPersona(persona),
    facts: withFullAnswers(
      [
        ...persona.facts.map((f) => (plan.confirm.includes(f.id) ? { ...f, source: "user" as const, status: "confirmed" as const } : f)),
        ...plan.create.map((content, i) => ({
          id: `answer-${i + 1}`,
          category: ANSWER_FACT_CATEGORY,
          content,
          source: "user" as const,
          status: "confirmed" as const,
        })),
      ],
      answers,
    ),
  };
  const rules: WorldRule[] = input.rules.map((r, i) => ({ id: `rule-${i + 1}`, description: r.description }));
  const startDate = gameStartDate();
  const setup = { persona: answered, title: input.title, premise: input.premise, rules, startDate };

  const output = await options.ai.createInitialWorld({ ...setup, signal: options.signal });
  // 身近な人と数値の初期値を組み込み、AIの人物のIDが身近な人と重なったら付け替える（プログラムが決める）
  const { state, choices: built } = buildInitialWorld(output, setup);
  // 文言の末尾の「（talk）」などは、プログラムで取り除く
  const choices = tidyChoiceLabels(built);

  const world = await prisma.$transaction(async (tx) => {
    // 人物像の項目を足すので、推測（inferPersonaFacts）と同じく持ち主で絞ってロックし、読み直して重複を除く。
    // AIを待つ間に持ち主でなくなっていたら、何も保存しない
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM personas WHERE id = ${persona.id} AND player_id = ${playerId} FOR UPDATE`;
    if (locked.length === 0) throw new ApiError("NOT_FOUND", "人物像が見つかりません。");
    const existing = await tx.personaFact.findMany({
      where: { personaId: persona.id },
      select: { id: true, content: true, status: true, createdAt: true },
    });
    // AIに渡した項目（回答と同じ内容の項目を含む）を、待つ間に本人が否定していたら（別のタブでの「違う」など）、
    // 生成結果は否定された人物像を使っているかもしれない。否定した人物像を物語に使わないため、結果を捨てて何も保存しない。
    // 書き直しはせず、本人に作り直してもらう（画面は AI_INVALID_OUTPUT を「もう一度試す」で扱う）
    const answerSet = new Set(answerContents);
    const rejectedWhileGenerating = existing.some(
      (f) =>
        f.status === PersonaFactStatus.REJECTED &&
        (passedToAi.has(f.id) || (!rejectedAtSend.has(f.id) && answerSet.has(f.content))),
    );
    if (rejectedWhileGenerating) {
      throw new ApiError("AI_INVALID_OUTPUT", "世界線を作っている間に、人物像の項目が「違う」に変わりました。その項目を使わずに作り直すので、もう一度作成してください。");
    }
    // AIを待つ間に項目が変わっていることがあるので、ロックしてから読み直した項目でもう一度突き合わせる
    const { confirm, create } = planAnswerFacts(existing, answerContents);
    if (confirm.length > 0) {
      await tx.personaFact.updateMany({
        where: { id: { in: confirm }, personaId: persona.id },
        data: { source: PersonaFactSource.USER, status: PersonaFactStatus.CONFIRMED },
      });
    }
    if (create.length > 0) {
      // 回答の順に並ぶよう、作った日時を1ミリ秒ずつずらす
      const times = nextFactTimes(existing, create.length);
      await tx.personaFact.createMany({
        data: create.map((content, i) => ({
          personaId: persona.id,
          category: ANSWER_FACT_CATEGORY,
          content,
          source: PersonaFactSource.USER,
          status: PersonaFactStatus.CONFIRMED,
          createdAt: times[i],
        })),
      });
    }
    if (confirm.length > 0 || create.length > 0) {
      // 項目は人物像の一部なので、項目を変えたら人物像の updatedAt も進める
      await tx.persona.update({ where: { id: persona.id }, data: { updatedAt: new Date() } });
    }
    return tx.world.create({
      data: {
        playerId,
        personaId: persona.id,
        title: input.title,
        premise: input.premise,
        nodes: {
          create: {
            parentId: null,
            turn: 0,
            state: WorldState.parse(state),
            // 完全に同じ段落が続いていれば1つにする（9Bの生成ミス。作り直さない）
            narrative: collapseRepeatedParagraphs(output.openingNarrative),
            choices,
          },
        },
      },
      include: { nodes: { select: NODE_SUMMARY_SELECT } },
    });
  });
  return toWorldDetail(world);
}

// ───── 世界線の取得 ─────

/**
 * 自分の世界線の一覧（更新が新しい順。同じなら作った日時・IDの新しい順）。ターンの状態（JSON）は読まない。
 * ターン数と最後に作られたターンは、自分の世界線のターンだけを数えて、DBで世界線ごとに1つ選ぶ（全体を読まない）。
 * Cookie が無い・不正（playerId が null）なら空の一覧
 */
export async function listWorlds(playerId: string | null): Promise<WorldListResponseBody> {
  if (playerId === null) return { worlds: [] };
  const rows = await prisma.world.findMany({
    where: { playerId },
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    select: { id: true, title: true, premise: true, createdAt: true, updatedAt: true },
  });
  if (rows.length === 0) return { worlds: [] };
  const ids = rows.map((w) => w.id);
  const [counts, latest] = await Promise.all([
    prisma.worldNode.groupBy({ by: ["worldId"], where: { worldId: { in: ids } }, _count: { _all: true } }),
    // 最後に作られたターン（画面の「続きから」で開く）。作った日時が同じならIDの大きい方
    prisma.$queryRaw<{ worldId: string; id: string }[]>`
      SELECT DISTINCT ON (world_id) world_id AS "worldId", id
      FROM world_nodes
      WHERE world_id = ANY(${ids})
      ORDER BY world_id, created_at DESC, id DESC`,
  ]);
  const countOf = new Map(counts.map((c) => [c.worldId, c._count._all]));
  const latestOf = new Map(latest.map((n) => [n.worldId, n.id]));
  return {
    worlds: rows.flatMap((w) => {
      const latestNodeId = latestOf.get(w.id);
      // 世界線は最初のターンと一緒に作るので、ターンの無い世界線は無いはず。あっても一覧全体を失敗させず、その世界線だけ出さない
      if (latestNodeId === undefined) {
        console.error(`世界線 ${w.id} にターンがありません（一覧に出しません）`);
        return [];
      }
      return [
        {
          id: w.id,
          title: w.title,
          premise: w.premise,
          nodeCount: countOf.get(w.id) ?? 0,
          latestNodeId,
          createdAt: w.createdAt.toISOString(),
          updatedAt: w.updatedAt.toISOString(),
        },
      ];
    }),
  };
}

/** 世界線の詳細と、すべてのターンの要約（分岐の木）。無い・他人のもの・プレイヤーが不明なら NOT_FOUND */
export async function getWorld(playerId: string | null, worldId: string): Promise<WorldDetailResponse> {
  const world =
    playerId === null
      ? null
      : await prisma.world.findFirst({ where: { id: worldId, playerId }, include: { nodes: { select: NODE_SUMMARY_SELECT } } });
  if (!world) throw new ApiError("NOT_FOUND", "世界線が見つかりません。");
  return toWorldDetail(world);
}

/** 1ターンの詳細。世界線が無い・他人のもの、またはその世界線のターンでなければ NOT_FOUND */
export async function getWorldNode(playerId: string | null, worldId: string, nodeId: string): Promise<WorldNodeResponse> {
  const world =
    playerId === null
      ? null
      : await prisma.world.findFirst({
          where: { id: worldId, playerId },
          select: { nodes: { where: { id: nodeId }, select: NODE_SELECT } },
        });
  if (!world) throw new ApiError("NOT_FOUND", "世界線が見つかりません。");
  const node = world.nodes[0];
  if (!node) throw new ApiError("NOT_FOUND", "ターンが見つかりません。");
  return toWorldNode(node);
}

// ───── 応答の形 ─────

/**
 * 内部の状態（WorldState）を、プレイヤーに見せる形（PublicWorldState）にする（設計書 11章）。
 * 見せてよい項目だけを選んで作る（内部の項目が増えても、ここに足さない限り外に出ない）。
 * 隠すもの：伏線（threads）・事実の一覧（facts）・登場人物の目的（goals）・知っている事実のID（knownFactIds）・記憶（memories）
 */
export function toPublicState(state: WorldState): PublicWorldStateResponse {
  return {
    turn: state.turn,
    currentDate: state.currentDate,
    premise: state.premise,
    protagonist: {
      occupation: state.protagonist.occupation,
      money: state.protagonist.money,
      abilities: [...state.protagonist.abilities],
      currentGoals: [...state.protagonist.currentGoals],
      stats: { ...state.protagonist.stats },
    },
    rules: state.rules.map((r) => ({ id: r.id, description: r.description })),
    characters: state.characters.map((c) => ({
      id: c.id,
      name: c.name,
      role: c.role,
      relationship: { description: c.relationship.description, recentChanges: [...c.relationship.recentChanges] },
      trust: c.trust,
      registeredPersonId: c.registeredPersonId,
    })),
    bonds: state.bonds.map((b) => ({ characterIds: [b.characterIds[0], b.characterIds[1]], closeness: b.closeness })),
    eventHistory: state.eventHistory.map((e) => ({
      id: e.id,
      turn: e.turn,
      at: e.at,
      title: e.title,
      summary: e.summary,
      category: e.category,
      causeEventIds: [...e.causeEventIds],
      outcome: e.outcome,
    })),
    pendingDecision: state.pendingDecision === null ? null : { eventId: state.pendingDecision.eventId, question: state.pendingDecision.question },
  };
}

/** 保存してある選択肢（intent つき）を、プレイヤーに返す形にする。行動の形（intent）はサーバーの中だけで使う */
export function toPublicChoices(stored: unknown): WorldNodeResponse["choices"] {
  return z
    .array(StoredChoice)
    .parse(stored)
    .map((c) => ({ id: c.id, label: c.label, kind: c.kind }));
}

/** 1ターンの詳細に使う列（再送の判定に使う requestId などは読まない） */
export const NODE_SELECT = {
  id: true,
  worldId: true,
  parentId: true,
  turn: true,
  state: true,
  narrative: true,
  choices: true,
  choiceTaken: true,
  createdAt: true,
} as const satisfies Prisma.WorldNodeSelect;

type NodeRow = Prisma.WorldNodeGetPayload<{ select: typeof NODE_SELECT }>;

export function toWorldNode(row: NodeRow): WorldNodeResponse {
  return {
    id: row.id,
    worldId: row.worldId,
    parentId: row.parentId,
    turn: row.turn,
    state: toPublicState(WorldState.parse(row.state)),
    narrative: row.narrative,
    choices: toPublicChoices(row.choices),
    choiceTaken: row.choiceTaken === null ? null : ChoiceTaken.parse(row.choiceTaken),
    createdAt: row.createdAt.toISOString(),
  };
}

/** 分岐の木の要約に使う列（状態は出来事の履歴と日付だけを読む） */
export const NODE_SUMMARY_SELECT = {
  id: true,
  parentId: true,
  turn: true,
  state: true,
  choiceTaken: true,
  createdAt: true,
} as const satisfies Prisma.WorldNodeSelect;

type NodeSummaryRow = Prisma.WorldNodeGetPayload<{ select: typeof NODE_SUMMARY_SELECT }>;

/**
 * そのターンで起きた世界の出来事のタイトル。無ければ行動の要約（行動の記録のタイトル）。最初のターンは null。
 * どちらも描写された場面なので、プレイヤーに見せてよい（設計書 11章）
 */
export function eventTitleOf(state: Pick<WorldState, "turn" | "eventHistory">): string | null {
  if (state.turn === 0) return null;
  const events = state.eventHistory.filter((e) => e.turn === state.turn);
  return (events.find((e) => e.outcome === null) ?? events.find((e) => e.outcome !== null))?.title ?? null;
}

/** 分岐の木の要約に要る部分だけ（状態全体は検証しない。ターンが増えても軽く、ほかの部分が壊れていても木は出せる） */
const SummaryState = WorldState.pick({ turn: true, currentDate: true, eventHistory: true });

export function toNodeSummary(row: NodeSummaryRow): WorldNodeSummaryResponse {
  const state = SummaryState.parse(row.state);
  return {
    id: row.id,
    parentId: row.parentId,
    turn: row.turn,
    currentDate: state.currentDate,
    eventTitle: eventTitleOf(state),
    choiceTaken: row.choiceTaken === null ? null : ChoiceTaken.parse(row.choiceTaken),
    createdAt: row.createdAt.toISOString(),
  };
}

type WorldRow = {
  id: string;
  personaId: string;
  title: string;
  premise: string;
  createdAt: Date;
  updatedAt: Date;
  nodes: NodeSummaryRow[];
};

export function toWorldDetail(world: WorldRow): WorldDetailResponse {
  const nodes = [...world.nodes].sort((a, b) => a.turn - b.turn || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  const root = nodes.find((n) => n.parentId === null);
  if (!root) throw new Error(`世界線 ${world.id} に最初のターンがありません`);
  return {
    id: world.id,
    personaId: world.personaId,
    title: world.title,
    premise: world.premise,
    rootNodeId: root.id,
    nodes: nodes.map(toNodeSummary),
    createdAt: world.createdAt.toISOString(),
    updatedAt: world.updatedAt.toISOString(),
  };
}
