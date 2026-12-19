/**
 * 人物像（現実のユーザー）の保存と取得。API（src/app/api/personas）からだけ使う。
 * ゲーム内の出来事でここを書き換えない（主人公の変化は WorldState.protagonist に持つ）。
 * 他のプレイヤーの人物像は「存在しない」として扱う（NOT_FOUND）。
 */
import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type {
  CreatePersonaFactRequest,
  CreatePersonaRequest,
  Persona,
  PersonaFact,
  UpdatePersonaFactRequest,
  UpdatePersonaRequest,
} from "@/contracts/schemas";
import type { Prisma } from "@/generated/prisma/client";
import { PersonaFactSource, PersonaFactStatus } from "@/generated/prisma/enums";
import { PersonaFactCategory, RegisteredPerson, StoryPreference, type UserPersona } from "@/lib/engine/schema";
import type { WorldLineAi } from "@/server/ai/port";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/api-error";

export type PersonaResponse = z.infer<typeof Persona>;
export type PersonaFactResponse = z.infer<typeof PersonaFact>;

// ───── DBの値 ⇔ 契約の値 ─────

const SOURCE_TO_API = { [PersonaFactSource.USER]: "user", [PersonaFactSource.AI_INFERENCE]: "ai_inference" } as const;
const STATUS_TO_API = {
  [PersonaFactStatus.CONFIRMED]: "confirmed",
  [PersonaFactStatus.UNCONFIRMED]: "unconfirmed",
  [PersonaFactStatus.REJECTED]: "rejected",
} as const;

export const SOURCE_TO_DB = { user: PersonaFactSource.USER, ai_inference: PersonaFactSource.AI_INFERENCE } as const;
export const STATUS_TO_DB = {
  confirmed: PersonaFactStatus.CONFIRMED,
  unconfirmed: PersonaFactStatus.UNCONFIRMED,
  rejected: PersonaFactStatus.REJECTED,
} as const;

const StoredPeople = z.array(RegisteredPerson);

type FactRow = { id: string; category: string; content: string; source: PersonaFactSource; status: PersonaFactStatus };
type PersonaRow = {
  id: string;
  occupation: string;
  interests: string[];
  values: string[];
  dailyLife: string;
  people: Prisma.JsonValue;
  storyPreference: Prisma.JsonValue;
  createdAt: Date;
  updatedAt: Date;
  facts: FactRow[];
};

/** 項目の並び順（作った順。同時刻ならIDで決める） */
export const FACT_ORDER = [{ createdAt: "asc" }, { id: "asc" }] as const satisfies Prisma.PersonaFactOrderByWithRelationInput[];

const WITH_FACTS = { facts: { orderBy: FACT_ORDER } } as const;

export function toPersonaFactResponse(row: FactRow): PersonaFactResponse {
  return {
    id: row.id,
    // DBの category は文字列なので、契約の区分に合うことを確かめてから返す
    category: PersonaFactCategory.parse(row.category),
    content: row.content,
    source: SOURCE_TO_API[row.source],
    status: STATUS_TO_API[row.status],
  };
}

export function toPersonaResponse(row: PersonaRow): PersonaResponse {
  return {
    id: row.id,
    occupation: row.occupation,
    interests: row.interests,
    values: row.values,
    dailyLife: row.dailyLife,
    people: StoredPeople.parse(row.people),
    facts: row.facts.map(toPersonaFactResponse),
    storyPreference: StoryPreference.parse(row.storyPreference),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** AIやエンジンに渡す形（日時を除いたもの） */
export function toUserPersona(persona: PersonaResponse): UserPersona {
  const { id, occupation, interests, values, dailyLife, facts, storyPreference, people } = persona;
  return { id, occupation, interests, values, dailyLife, facts, storyPreference, people };
}

// ───── 取得 ─────

/** そのプレイヤーの人物像を取る。無い・他人のもの・プレイヤーが不明（null）なら NOT_FOUND */
export async function findOwnedPersona(playerId: string | null, personaId: string): Promise<PersonaResponse> {
  const row =
    playerId === null ? null : await prisma.persona.findFirst({ where: { id: personaId, playerId }, include: WITH_FACTS });
  if (!row) throw new ApiError("NOT_FOUND", "人物像が見つかりません。");
  return toPersonaResponse(row);
}

/** そのプレイヤーの最新の人物像（作った日時が新しいもの）。無ければ NOT_FOUND */
export async function getCurrentPersona(playerId: string | null): Promise<PersonaResponse> {
  const row =
    playerId === null
      ? null
      : await prisma.persona.findFirst({
          where: { playerId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          include: WITH_FACTS,
        });
  if (!row) throw new ApiError("NOT_FOUND", "人物像がまだありません。");
  return toPersonaResponse(row);
}

// ───── 作成・変更 ─────

export async function createPersona(playerId: string, input: z.infer<typeof CreatePersonaRequest>): Promise<PersonaResponse> {
  const people = input.people.map((p) => ({ id: randomUUID(), nickname: p.nickname, relation: p.relation, note: p.note }));
  const row = await prisma.persona.create({
    data: {
      playerId,
      occupation: input.occupation,
      interests: input.interests,
      values: input.values,
      dailyLife: input.dailyLife,
      people,
      storyPreference: input.storyPreference,
    },
    include: WITH_FACTS,
  });
  return toPersonaResponse(row);
}

type PeopleInput = NonNullable<z.infer<typeof UpdatePersonaRequest>["people"]>;

/**
 * 身近な人の一覧を、送られた一覧で置き換える。
 * id 付きは既存の人の更新（その人物像に無い id は CONFLICT）、id 無しは新しい人（IDはサーバーが作る）
 */
export function replacePeople(current: RegisteredPerson[], input: PeopleInput): RegisteredPerson[] {
  const known = new Set(current.map((p) => p.id));
  const unknown = input.flatMap((p) => (p.id !== undefined && !known.has(p.id) ? [p.id] : []));
  if (unknown.length > 0) {
    throw new ApiError("CONFLICT", "登録されていない身近な人が指定されました。画面を読み込み直してください。", { unknownPersonIds: unknown });
  }
  return input.map((p) => ({ id: p.id ?? randomUUID(), nickname: p.nickname, relation: p.relation, note: p.note }));
}

export async function updatePersona(
  playerId: string | null,
  personaId: string,
  input: z.infer<typeof UpdatePersonaRequest>,
): Promise<PersonaResponse> {
  if (playerId === null) throw new ApiError("NOT_FOUND", "人物像が見つかりません。");
  const row = await prisma.$transaction(async (tx) => {
    // 身近な人は読んで置き換えるので、同じ人物像への同時の変更を順番にする
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM personas WHERE id = ${personaId} AND player_id = ${playerId} FOR UPDATE`;
    if (locked.length === 0) throw new ApiError("NOT_FOUND", "人物像が見つかりません。");
    const current = await tx.persona.findUniqueOrThrow({ where: { id: personaId }, select: { people: true } });
    const data: Prisma.PersonaUpdateInput = {};
    if (input.occupation !== undefined) data.occupation = input.occupation;
    if (input.interests !== undefined) data.interests = input.interests;
    if (input.values !== undefined) data.values = input.values;
    if (input.dailyLife !== undefined) data.dailyLife = input.dailyLife;
    if (input.storyPreference !== undefined) data.storyPreference = input.storyPreference;
    if (input.people !== undefined) data.people = replacePeople(StoredPeople.parse(current.people), input.people);
    return tx.persona.update({ where: { id: personaId }, data, include: WITH_FACTS });
  });
  return toPersonaResponse(row);
}

// ───── 人物像の項目（本人の追加・確認・否定・修正） ─────
// 項目は人物像の一部なので、項目を変えたら人物像の updatedAt も進める（画面の固定データと同じ）。
// 持ち主の確認・項目の変更・updatedAt を1つのトランザクションにし、失敗したら何も変えない

/** 本人が項目を追加する（source=user, status=confirmed） */
export async function createPersonaFact(
  playerId: string | null,
  personaId: string,
  input: z.infer<typeof CreatePersonaFactRequest>,
): Promise<PersonaFactResponse> {
  return prisma.$transaction(async (tx) => {
    await touchOwnedPersona(tx, playerId, personaId);
    const row = await tx.personaFact.create({
      data: {
        personaId,
        category: input.category,
        content: input.content,
        source: PersonaFactSource.USER,
        status: PersonaFactStatus.CONFIRMED,
      },
    });
    return toPersonaFactResponse(row);
  });
}

/**
 * 項目を「合っている（confirm）」「違う（reject）」「修正する（edit）」のどれか1つで変える。
 * edit は本人が書いた内容になるので source=user, status=confirmed にする。
 * reject した項目は消さずに残す（AIに同じことを推測させないため）
 */
export async function updatePersonaFact(
  playerId: string | null,
  personaId: string,
  factId: string,
  input: z.infer<typeof UpdatePersonaFactRequest>,
): Promise<PersonaFactResponse> {
  const data: Prisma.PersonaFactUpdateManyMutationInput =
    input.action === "confirm"
      ? { status: PersonaFactStatus.CONFIRMED }
      : input.action === "reject"
        ? { status: PersonaFactStatus.REJECTED }
        : { content: input.content, source: PersonaFactSource.USER, status: PersonaFactStatus.CONFIRMED };
  return prisma.$transaction(async (tx) => {
    await touchOwnedPersona(tx, playerId, personaId);
    // 別の人物像の項目IDを指定されても変えないよう、人物像と項目の組で絞る
    const { count } = await tx.personaFact.updateMany({ where: { id: factId, personaId }, data });
    if (count === 0) throw new ApiError("NOT_FOUND", "人物像の項目が見つかりません。");
    return toPersonaFactResponse(await tx.personaFact.findUniqueOrThrow({ where: { id: factId } }));
  });
}

/** その人物像がこのプレイヤーのものなら updatedAt を進める。違えば（無い・他人のもの・プレイヤー不明）NOT_FOUND */
async function touchOwnedPersona(tx: Prisma.TransactionClient, playerId: string | null, personaId: string): Promise<void> {
  const { count } =
    playerId === null ? { count: 0 } : await tx.persona.updateMany({ where: { id: personaId, playerId }, data: { updatedAt: new Date() } });
  if (count === 0) throw new ApiError("NOT_FOUND", "人物像が見つかりません。");
}

// ───── AIによる推測（「AIが理解したあなた」） ─────

/**
 * AIに人物像を推測させ、未確認の項目（source=ai_inference, status=unconfirmed）として追加する。
 * AIには否定した項目も渡す（「推測しない内容」として。物語のプロンプトには入れない）。
 * AIが既にある項目（否定したものを含む）と同じ内容を返しても、保存しない（プロバイダーによらずここでも防ぐ）
 */
export async function inferPersonaFacts(
  playerId: string | null,
  personaId: string,
  options: { ai: WorldLineAi; signal?: AbortSignal },
): Promise<PersonaResponse> {
  const persona = await findOwnedPersona(playerId, personaId);
  const output = await options.ai.inferPersonaFacts({ persona: toUserPersona(persona), signal: options.signal });

  const row = await prisma.$transaction(async (tx) => {
    // AIを待っている間に項目が変わっていることがあるので、ロックしてから読み直して重複を除く。
    // ロックも持ち主で絞る（updatePersona と同じ。持ち主の確認とロックの間に隙間を作らない）
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM personas WHERE id = ${personaId} AND player_id = ${playerId} FOR UPDATE`;
    if (locked.length === 0) throw new ApiError("NOT_FOUND", "人物像が見つかりません。");
    const existing = await tx.personaFact.findMany({ where: { personaId }, select: { content: true, createdAt: true } });
    const known = new Set(existing.map((f) => f.content.trim()));
    const fresh = output.facts.flatMap((f) => {
      const content = f.content.trim();
      if (!content || known.has(content)) return [];
      known.add(content);
      return [{ personaId, category: f.category, content, source: PersonaFactSource.AI_INFERENCE, status: PersonaFactStatus.UNCONFIRMED }];
    });
    if (fresh.length > 0) {
      const times = nextFactTimes(existing, fresh.length);
      await tx.personaFact.createMany({ data: fresh.map((f, i) => ({ ...f, createdAt: times[i] })) });
      // 項目は人物像の一部なので、増えたら人物像の updatedAt も進める（何も増えなければ変えない）
      await tx.persona.update({ where: { id: personaId }, data: { updatedAt: new Date() } });
    }
    return tx.persona.findUniqueOrThrow({ where: { id: personaId }, include: WITH_FACTS });
  });
  return toPersonaResponse(row);
}

/**
 * まとめて追加する項目の作成日時。既にある項目より後で、渡した順に1ミリ秒ずつずらす
 * （同じトランザクションの行は作成日時が同じになり、並び順がIDまかせになるため）
 */
export function nextFactTimes(existing: ReadonlyArray<{ createdAt: Date }>, count: number, now: Date = new Date()): Date[] {
  const latest = Math.max(now.getTime(), ...existing.map((f) => f.createdAt.getTime() + 1));
  return Array.from({ length: count }, (_, i) => new Date(latest + i));
}

/**
 * AIに渡した項目（IDと内容）のどれかが、生成を待つ間に否定されたか、修正で内容が変わったか（保存の直前に、ロックしてから読み直した項目で確かめる）。
 * 「合っている」になっただけ（内容は同じ）なら変わっていない。渡した項目が見つからなければ、変わったものとして扱う
 */
export function changedSinceSent(
  sent: ReadonlyMap<string, string>,
  current: ReadonlyArray<{ id: string; content: string; status: PersonaFactStatus }>,
): boolean {
  const byId = new Map(current.map((f) => [f.id, f]));
  return [...sent].some(([id, content]) => {
    const now = byId.get(id);
    return !now || now.status === PersonaFactStatus.REJECTED || now.content !== content;
  });
}
