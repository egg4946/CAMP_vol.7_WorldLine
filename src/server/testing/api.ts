/**
 * APIの実装（route.ts）をテストするための道具。テストからだけ使う。
 *
 * 各テストファイルで、Next.jsの関数を次のように置き換えてから使う（vi.mock はファイルごとに書く必要がある）：
 *
 *   vi.mock("next/server", () => ({ connection: async () => {} }));
 *   vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));
 *   vi.mock("next/headers", async () => {
 *     const { cookieJar } = await import("@/server/testing/cookie-jar");
 *     return { cookies: async () => cookieJar };
 *   });
 *
 * next/headers の置き換えは、必ず testing/cookie-jar（何も読み込まないファイル）から cookieJar を取る。
 * このファイル（testing/api）から取ると、読み込む順番によって循環して cookies() が未定義を返す
 *
 * DBはテスト用のDB（TEST_DATABASE_URL。vitest.setup.ts が DATABASE_URL に入れる）を使う。テストは並行して動くので、
 * テーブルを消さずに、テストごとに新しいプレイヤーを作って、そのプレイヤーのデータだけを見る。
 * DBを使うテストファイルは、このファイルを最初に読み込む（@/server/db より先に。DBの設定が無いときに、ここで分かりやすく止めるため）
 */
import { CONSENT_HEADER } from "@/contracts/endpoint";
import { consentVersion } from "@/lib/consent";
import { aiProvider } from "@/server/ai/config";
import { PLAYER_COOKIE } from "@/server/player-cookie";
import { cookieJar } from "./cookie-jar";
import { TEST_DATABASE_HELP } from "./test-database";

// DBを使うテストだけがこのファイルを読み込む。テスト用のDBが無ければ、スキップせずに止める（AGENTS.md）
if (!process.env.TEST_DATABASE_URL) {
  throw new Error(`DBを使うテストには TEST_DATABASE_URL が必要です（${TEST_DATABASE_HELP}）`);
}

export { cookieJar };

/** 次のリクエストを、このプレイヤーのCookie付き（null なら無し）にする */
export function actAs(playerId: string | null): void {
  cookieJar.incoming.clear();
  cookieJar.issued.length = 0;
  if (playerId !== null) cookieJar.incoming.set(PLAYER_COOKIE, playerId);
}

/** Cookieに生の値を入れる（不正なCookieのテスト用） */
export function actWithRawCookie(value: string): void {
  actAs(null);
  cookieJar.incoming.set(PLAYER_COOKIE, value);
}

/** 発行されたプレイヤーのCookieの値（無ければ undefined） */
export function issuedPlayerId(): string | undefined {
  return cookieJar.issued.find((c) => c.name === PLAYER_COOKIE)?.value;
}

/** 今の送り先（AI_PROVIDER）に同意済みのヘッダー。同意が要るAPI（契約の consent: "required"）に付ける */
export function consentHeaders(): Record<string, string> {
  return { [CONSENT_HEADER]: consentVersion(aiProvider()) };
}

/** 同意済みのヘッダーを付ける（同意が要らないAPIでは使われない） */
export function jsonRequest(method: string, path: string, body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { ...consentHeaders(), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Route Handler の第2引数（パスパラメータ） */
export function routeContext(params: Record<string, string> = {}) {
  return { params: Promise.resolve(params) };
}

/** テスト用の基本プロフィール（createPersona の最小の入力） */
export const TEST_PROFILE = {
  occupation: "大学生",
  interests: ["ゲーム", "プログラミング"],
  values: ["自由"],
};

/**
 * 新しいプレイヤーとして人物像を作り（createPersona を本当に呼ぶ）、以後そのプレイヤーとして振る舞う。
 * 呼ぶテストファイルでは next/headers などの置き換え（このファイルの先頭の説明）が必要
 */
export async function newPlayerWithPersona(body: Record<string, unknown> = TEST_PROFILE) {
  const { POST } = await import("@/app/api/personas/route");
  const { Persona } = await import("@/contracts/schemas");
  actAs(null);
  const res = await POST(jsonRequest("POST", "/api/personas", body));
  if (res.status !== 201) throw new Error(`人物像を作れませんでした（${res.status}）`);
  const playerId = issuedPlayerId();
  if (!playerId) throw new Error("Cookieが発行されていません");
  actAs(playerId);
  return { playerId, persona: Persona.parse(await res.json()) };
}

/**
 * 別の接続（pid）が持っているロックを、ほかの接続が待ち始めるまで待つ。待ち始めなければ失敗する
 * （pg_blocking_pids：その接続を止めている接続の一覧）
 */
export async function waitUntilBlockedBy(pid: number, timeoutMs = 5000): Promise<void> {
  // このファイルは @/server/db より先に読み込むので、DBは使うときに読み込む
  const { prisma } = await import("@/server/db");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
    if (waiting > 0) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("ほかの処理がロックを待ち始めませんでした（ロックを取っていない可能性があります）");
}
