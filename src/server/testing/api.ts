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
 * DBは本物（.env または環境変数の DATABASE_URL）を使う。テストは並行して動くので、
 * テーブルを消さずに、テストごとに新しいプレイヤーを作って、そのプレイヤーのデータだけを見る。
 */
import { PLAYER_COOKIE } from "@/server/player";
import { cookieJar } from "./cookie-jar";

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

export function jsonRequest(method: string, path: string, body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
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
