/**
 * プレイヤーの識別（Cookie `wl_player`）。MVPでは認証なしの匿名プレイヤー。
 * - 発行するのは createPersona だけ（契約の player: "issue"）。ほかのAPIは読むだけ（player: "required"）
 * - Cookieが無い・不正な場合は「リソースを1つも持たないプレイヤー」として扱う（個別の取得・操作は NOT_FOUND、一覧は空）。
 *   そのため読むだけのAPIは、DBにプレイヤーがいるかを確かめずに、IDで絞り込むだけでよい
 */
import "server-only";
import { cookies } from "next/headers";
import { z } from "zod";
import { prisma } from "@/server/db";

/** Cookieの名前（OpenAPIの securitySchemes と同じ。テストで一致を確かめる） */
export const PLAYER_COOKIE = "wl_player";

/** Cookieの有効期限（約1年） */
const PLAYER_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

const PlayerId = z.uuid();

/** Cookieのプレイヤーを返す。無い・形が不正なら null（＝リソースを1つも持たないプレイヤー） */
export async function currentPlayerId(): Promise<string | null> {
  const value = (await cookies()).get(PLAYER_COOKIE)?.value;
  const parsed = PlayerId.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * Cookieのプレイヤーを返す。Cookieが無い・不正、またはそのプレイヤーがDBにいなければ、新しく作ってCookieを発行する。
 * createPersona（契約の player: "issue"）だけが使う
 */
export async function ensurePlayerId(): Promise<string> {
  const existing = await currentPlayerId();
  if (existing !== null && (await prisma.player.findUnique({ where: { id: existing }, select: { id: true } }))) {
    return existing;
  }
  const player = await prisma.player.create({ data: {}, select: { id: true } });
  (await cookies()).set(PLAYER_COOKIE, player.id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: PLAYER_COOKIE_MAX_AGE,
  });
  return player.id;
}
