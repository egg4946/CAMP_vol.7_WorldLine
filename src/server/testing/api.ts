/**
 * APIの実装（route.ts）をテストするための道具。テストからだけ使う。
 *
 * 各テストファイルで、Next.jsの関数を次のように置き換えてから使う（vi.mock はファイルごとに書く必要がある）：
 *
 *   vi.mock("next/server", () => ({ connection: async () => {} }));
 *   vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));
 *   vi.mock("next/headers", () => ({ cookies: async () => cookieJar }));
 *
 * DBは本物（.env または環境変数の DATABASE_URL）を使う。テストは並行して動くので、
 * テーブルを消さずに、テストごとに新しいプレイヤーを作って、そのプレイヤーのデータだけを見る。
 */
import { PLAYER_COOKIE } from "@/server/player";

type CookieOptions = Record<string, unknown>;

/** next/headers の cookies() の代わり。届いたCookie（incoming）と、発行したCookie（issued）を持つ */
export const cookieJar = {
  incoming: new Map<string, string>(),
  issued: [] as Array<{ name: string; value: string; options: CookieOptions | undefined }>,
  get(name: string) {
    const value = this.incoming.get(name);
    return value === undefined ? undefined : { name, value };
  },
  set(name: string, value: string, options?: CookieOptions) {
    this.issued.push({ name, value, options });
  },
};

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
