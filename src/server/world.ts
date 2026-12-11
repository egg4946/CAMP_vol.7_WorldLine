/**
 * 世界線とターンの保存と取得。API（src/app/api/world-setups・worlds）からだけ使う。
 * 内部の状態（WorldState）はDBとサーバーの中だけで使い、APIでは公開用（PublicWorldState）にして返す。
 * 他のプレイヤーの世界線は「存在しない」として扱う（NOT_FOUND）。
 */
import "server-only";
import { z } from "zod";
import type { CreateWorldRequest, CreateWorldSetupRequest, WorldDetail, WorldNodeSummary, WorldSetupProposal } from "@/contracts/schemas";
import { ChoiceTaken } from "@/contracts/schemas";
import type { Prisma } from "@/generated/prisma/client";
import { PersonaFactSource, PersonaFactStatus } from "@/generated/prisma/enums";
import { buildInitialWorld } from "@/lib/engine/relations";
import { WorldState, type PersonaFact, type UserPersona, type WorldRule } from "@/lib/engine/schema";
import { AiError } from "@/server/ai/errors";
import type { WorldLineAi } from "@/server/ai/port";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/api-error";
import { findOwnedPersona, nextFactTimes, STATUS_TO_DB, toUserPersona } from "@/server/persona";

export type WorldSetupProposalResponse = z.infer<typeof WorldSetupProposal>;
export type WorldDetailResponse = z.infer<typeof WorldDetail>;
type WorldNodeSummaryResponse = z.infer<typeof WorldNodeSummary>;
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
  const { state, choices } = buildInitialWorld(output, setup);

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
            narrative: output.openingNarrative,
            choices,
          },
        },
      },
      include: { nodes: { select: NODE_SUMMARY_SELECT } },
    });
  });
  return toWorldDetail(world);
}

// ───── 応答の形 ─────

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
export function eventTitleOf(state: WorldState): string | null {
  if (state.turn === 0) return null;
  const events = state.eventHistory.filter((e) => e.turn === state.turn);
  return (events.find((e) => e.outcome === null) ?? events.find((e) => e.outcome !== null))?.title ?? null;
}

export function toNodeSummary(row: NodeSummaryRow): WorldNodeSummaryResponse {
  const state = WorldState.parse(row.state);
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
