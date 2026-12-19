/**
 * ターンを進める（advanceWorldNode。設計書 11章）。API（src/app/api/worlds/[worldId]/nodes/[nodeId]/advance）からだけ使う。
 *
 * - ストリームを始める前に確かめる：持ち主・世界線とターンの対応・選択肢の存在・requestId の重複（ここで失敗したら JSON のエラー）
 * - 「世界線・進める元のターン・requestId」の組で処理中を覚える（turn_request_locks）。同じ組が処理中なら 409 REQUEST_IN_PROGRESS
 * - 同じ組が保存済みなら、内容（action と timeSkip）が同じなら既存のターンを done だけで返し、違えば 409 CONFLICT
 * - ターンは、すべて成功して保存したときだけ残る。AIのエラー・切断なら何も保存しない（同じ requestId で再試行してよい）
 * - AIに渡した人物像の項目を、生成を待つ間に本人が否定していたら、生成結果を捨てて何も保存しない（createWorld と同じ）
 * - 保存してから done を送る。返すターンは公開用の形（toWorldNode）
 */
import "server-only";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type { AdvanceRequest, TurnStreamEvent } from "@/contracts/schemas";
import { Prisma } from "@/generated/prisma/client";
import { TimeSkip as DbTimeSkip } from "@/generated/prisma/enums";
import { Choice as StoredChoice, WorldState, type TimeSkip } from "@/lib/engine/schema";
import type { Rng } from "@/lib/engine/scoring";
import type { WorldLineAi } from "@/server/ai/port";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/api-error";
import { changedSinceSent, findOwnedPersona, toUserPersona } from "@/server/persona";
import { runTurn, type TurnResult } from "@/server/simulation/turn";
import { NODE_SELECT, toWorldNode } from "@/server/world";

type AdvanceBody = z.infer<typeof AdvanceRequest>;
type StreamEvent = z.infer<typeof TurnStreamEvent>;
type AdvanceOptions = {
  ai: WorldLineAi;
  signal?: AbortSignal;
  /** 行動の成否・世界の出来事の抽選に使う乱数（テストで固定する） */
  rng?: Rng;
};

/**
 * 処理中の目印がこれより古ければ、異常終了（サーバーの停止など）で残ったものとみなして消してよい。
 * 1ターンはAIを最大4回呼び、1回の制限時間は120秒（作り直し1回あり）、AIの待ち行列もあるので、十分に長くとる
 */
export const STALE_LOCK_MS = 30 * 60 * 1000;

const TIME_SKIP_TO_DB: Record<TimeSkip, DbTimeSkip> = {
  hours: DbTimeSkip.HOURS,
  day: DbTimeSkip.DAY,
  week: DbTimeSkip.WEEK,
  month: DbTimeSkip.MONTH,
  year: DbTimeSkip.YEAR,
};

/** 保存済みのターンのリクエストと、今のリクエストの内容が同じか（timeSkip の省略は契約で "day" になる。保存のときは必ず入れている） */
function sameRequest(saved: { requestAction: unknown; requestTimeSkip: DbTimeSkip | null }, body: AdvanceBody): boolean {
  if (saved.requestTimeSkip !== TIME_SKIP_TO_DB[body.timeSkip]) return false;
  const action = saved.requestAction as Partial<Record<string, unknown>> | null;
  if (action === null || typeof action !== "object") return false;
  return body.action.type === "choice"
    ? action.type === "choice" && action.choiceId === body.action.choiceId
    : action.type === "free_text" && action.text === body.action.text;
}

/** 同じ組で保存済みのターン。あれば、内容が同じなら done だけのストリーム、違えば CONFLICT */
async function findSaved(worldId: string, parentId: string, body: AdvanceBody) {
  const saved = await prisma.worldNode.findFirst({
    where: { worldId, parentId, requestId: body.requestId },
    select: { ...NODE_SELECT, requestAction: true, requestTimeSkip: true },
  });
  if (!saved) return null;
  if (!sameRequest(saved, body)) throw new ApiError("CONFLICT", "同じ requestId で、内容の違うリクエストが送られました。新しい requestId で送り直してください。");
  return saved;
}

async function* doneOnly(node: Parameters<typeof toWorldNode>[0]): AsyncGenerator<StreamEvent> {
  yield { type: "done", node: toWorldNode(node) };
}

/** 処理中の目印を取る。取れたら目印のID、同じ組が処理中なら null（古すぎる目印は消して1回だけ取り直す） */
async function acquireLock(worldId: string, parentId: string, requestId: string): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    // IDを先に決めておく（取れたあとに読み直さない。読み直しに失敗して目印だけ残ることがないように）
    const id = randomUUID();
    const { count } = await prisma.turnRequestLock.createMany({ data: [{ id, worldId, parentId, requestId }], skipDuplicates: true });
    if (count === 1) return id;
    const stale = await prisma.turnRequestLock.deleteMany({
      where: { worldId, parentId, requestId, createdAt: { lt: new Date(Date.now() - STALE_LOCK_MS) } },
    });
    if (stale.count === 0) return null;
    console.error(`advanceWorldNode：古い処理中の目印を消しました（世界線 ${worldId}）`);
  }
  return null;
}

async function releaseLock(lockId: string): Promise<void> {
  try {
    await prisma.turnRequestLock.deleteMany({ where: { id: lockId } });
  } catch {
    // 消せなくても、古い目印は次の同じリクエストで消える（STALE_LOCK_MS）
    console.error("advanceWorldNode：処理中の目印を消せませんでした");
  }
}

/**
 * ターンを進める。ストリームを始める前の確認に失敗したら ApiError を投げる（JSON のエラーになる）。
 * 確認が済んだら、TurnStreamEvent を順に返すストリームを返す
 */
export async function advanceWorldNode(
  playerId: string | null,
  worldId: string,
  nodeId: string,
  body: AdvanceBody,
  options: AdvanceOptions,
): Promise<AsyncIterable<StreamEvent>> {
  // 1. 持ち主と、世界線とターンの対応
  if (playerId === null) throw new ApiError("NOT_FOUND", "世界線が見つかりません。");
  const world = await prisma.world.findFirst({
    where: { id: worldId, playerId },
    select: { personaId: true, nodes: { where: { id: nodeId }, select: { id: true, state: true, choices: true, narrative: true } } },
  });
  if (!world) throw new ApiError("NOT_FOUND", "世界線が見つかりません。");
  const parent = world.nodes[0];
  if (!parent) throw new ApiError("NOT_FOUND", "ターンが見つかりません。");

  // 2. 同じ requestId で保存済みなら、既存のターンを返す（選択肢の確認より先：保存済みなら選んだ時点では存在した）
  const saved = await findSaved(worldId, parent.id, body);
  if (saved) return doneOnly(saved);

  // 3. 選択肢の存在
  const choices = StoredChoice.array().parse(parent.choices);
  if (body.action.type === "choice") {
    const choiceId = body.action.choiceId;
    if (!choices.some((c) => c.id === choiceId)) throw new ApiError("CONFLICT", "その選択肢はこのターンにありません。");
  }

  // 4. 処理中の目印を取る。取れなければ処理中（終わってから送り直せば、上の 2 で保存済みのターンが返る）
  const lockId = await acquireLock(worldId, parent.id, body.requestId);
  if (lockId === null) {
    throw new ApiError("REQUEST_IN_PROGRESS", "同じリクエストを処理中です。少し待ってから、同じ requestId で送り直してください。");
  }

  try {
    // 2 の確認のあと、目印を取るまでの間に、別の処理が保存して目印を消していた場合（もう一度作ると二重になる）
    const raced = await findSaved(worldId, parent.id, body);
    if (raced) {
      await releaseLock(lockId);
      return doneOnly(raced);
    }
    // 人物像は今のもの（ゲーム内の出来事では書き換えない）
    const persona = toUserPersona(await findOwnedPersona(playerId, world.personaId));
    const state = WorldState.parse(parent.state);
    // AIに渡す項目と内容（否定した項目はプロンプトに入らない）。待つ間に否定・修正されたかを、保存のときに見分けるために覚えておく
    const passedToAi = new Map(persona.facts.filter((f) => f.status !== "rejected").map((f) => [f.id, f.content]));
    const save: SaveTarget = { worldId, parentId: parent.id, playerId, personaId: persona.id, passedToAi, lockId, signal: options.signal };
    return turnStream({ save, body, persona, state, choices, previousNarrative: parent.narrative, options });
  } catch (error) {
    await releaseLock(lockId);
    throw error;
  }
}

/** 保存に要るもの */
type SaveTarget = {
  worldId: string;
  parentId: string;
  playerId: string;
  personaId: string;
  /** AIに渡した人物像の項目のIDと内容 */
  passedToAi: Map<string, string>;
  lockId: string;
  /** 切断の合図（人物像のロックを待ったあとにも確かめる） */
  signal?: AbortSignal;
};

async function* turnStream(input: {
  save: SaveTarget;
  body: AdvanceBody;
  persona: ReturnType<typeof toUserPersona>;
  state: WorldState;
  choices: z.infer<typeof StoredChoice>[];
  /** 進める元のターンの本文（描写で、場所と状況をその続きから始めるため） */
  previousNarrative: string;
  options: AdvanceOptions;
}): AsyncGenerator<StreamEvent> {
  const { save, body, options } = input;
  let turn: ReturnType<typeof runTurn> | undefined;
  try {
    yield { type: "simulating" };
    turn = runTurn({
      ai: options.ai,
      persona: input.persona,
      state: input.state,
      action: body.action,
      choices: input.choices,
      previousNarrative: input.previousNarrative,
      timeSkip: body.timeSkip,
      rng: options.rng ?? Math.random,
      signal: options.signal,
    });
    let step = await turn.next();
    while (!step.done) {
      yield step.value;
      step = await turn.next();
    }
    // 切断されていたら保存しない（同じ requestId で再試行すると、新しく処理する）
    options.signal?.throwIfAborted();
    const node = await saveTurn(save, body, step.value);
    // done を送る前に目印を消す（ストリームが閉じたあとの finally を待たない。保存と一緒に消えていれば何もしない）
    await releaseLock(save.lockId);
    yield { type: "done", node: toWorldNode(node) };
  } finally {
    // 途中で閉じられたら、中のターンの処理も閉じる
    await turn?.return(undefined as never).catch(() => {});
    // 成功なら保存と一緒に消えている。失敗・切断ならここで消す（同じ requestId で再試行できるように）
    await releaseLock(save.lockId);
  }
}

/** 新しいターンを保存し、世界線の更新日時を進め、処理中の目印を消す（1つのトランザクション） */
async function saveTurn(save: SaveTarget, body: AdvanceBody, result: TurnResult) {
  try {
    return await insertTurn(save, body, result);
  } catch (error) {
    // 同じ組のターンが先に保存されていた（古い目印を消して処理し直した場合などの、まれな競合）。
    // 内容が同じなら、その保存済みのターンを返す
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const saved = await prisma.worldNode.findFirst({
        where: { worldId: save.worldId, parentId: save.parentId, requestId: body.requestId },
        select: { ...NODE_SELECT, requestAction: true, requestTimeSkip: true },
      });
      if (saved && sameRequest(saved, body)) return saved;
      // ストリームの途中なので CONFLICT は返せない（契約で始める前だけ）。想定外のエラーとして扱う
      throw new Error("advanceWorldNode：同じ requestId で内容の違うターンが先に保存されていました");
    }
    throw error;
  }
}

async function insertTurn(save: SaveTarget, body: AdvanceBody, result: TurnResult) {
  const { worldId, parentId, playerId, personaId, passedToAi, lockId, signal } = save;
  return prisma.$transaction(async (tx) => {
    // 項目を変える処理（否定・修正・追加・推測）はどれも先に人物像の行を更新・ロックするので、
    // ここで共有ロックを取れば、それらと保存の順番が決まる（人物像は書き換えないので FOR SHARE で足りる）
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM personas WHERE id = ${personaId} AND player_id = ${playerId} FOR SHARE`;
    // ストリームの途中なので NOT_FOUND は返せない（持ち主を変えるAPIは無いので、起きないはずのこと）
    if (locked.length === 0) throw new Error("advanceWorldNode：保存のときに人物像が見つかりませんでした");
    // ロックを待つ間に切断されていたら保存しない（同じ requestId で再試行すると、新しく処理する）
    signal?.throwIfAborted();
    // AIに渡した項目を、待つ間に本人が否定・修正していたら（別のタブでの「違う」「修正する」など）、
    // 生成結果は否定された・古い内容の人物像を使っているかもしれない。
    // 否定・修正した人物像を物語に使わないため、結果を捨てて何も保存しない（画面は「同じリクエストでもう一度」で扱い、作り直せば今の内容を使う）
    const current = await tx.personaFact.findMany({ where: { personaId, id: { in: [...passedToAi.keys()] } }, select: { id: true, content: true, status: true } });
    if (changedSinceSent(passedToAi, current)) {
      throw new ApiError("AI_INVALID_OUTPUT", "ターンを進めている間に、人物像の項目が「違う」か修正に変わりました。今の内容で作り直すので、もう一度進めてください。");
    }
    const node = await tx.worldNode.create({
      data: {
        worldId,
        parentId,
        turn: result.state.turn,
        state: WorldState.parse(result.state),
        narrative: result.narrative,
        choices: result.choices,
        choiceTaken: result.choiceTaken,
        requestId: body.requestId,
        requestAction: body.action,
        requestTimeSkip: TIME_SKIP_TO_DB[body.timeSkip],
      },
      select: NODE_SELECT,
    });
    await tx.world.update({ where: { id: worldId }, data: { updatedAt: node.createdAt } });
    await tx.turnRequestLock.deleteMany({ where: { id: lockId } });
    // 書き込みが別の保存（同じ世界線の行）を待つ間に切断されていたら、コミットせずに取り消す
    signal?.throwIfAborted();
    return node;
  });
}
