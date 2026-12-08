/**
 * next/headers の cookies() の代わり（テスト用）。届いたCookie（incoming）と、発行したCookie（issued）を持つ。
 * vi.mock の中から読み込むので、ほかのモジュールに依存させない（循環を避ける）
 */
type CookieOptions = Record<string, unknown>;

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
