/**
 * テスト用のDBの決め方。vitest.setup.ts と scripts/db-test-prepare.mts が使う。
 *
 * テストはプレイヤーや人物像を作って消さないので、アプリ用のDB（DATABASE_URL）には書かせない。
 * テスト用のDBは TEST_DATABASE_URL で指定させ、DATABASE_URL にはフォールバックしない。
 * 手元では .env、CIでは環境変数で渡す（環境変数があればそちらを使う）。
 */
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";

export const TEST_DATABASE_HELP = "docs/setup.md の「テスト用のDB」を参照";

/** .env を読む（無ければ空）。process.env には入れない */
export function readDotEnv(file: string): Record<string, string> {
  return existsSync(file) ? parse(readFileSync(file)) : {};
}

/** 同じDBを指しているか（ホスト・ポート・DB名で比べる。localhost と 127.0.0.1 は同じとみなす。sslmode などは見ない） */
export function sameDatabase(a: string, b: string): boolean {
  const key = (raw: string) => {
    const url = new URL(raw);
    const host = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ? "localhost" : url.hostname.toLowerCase();
    return `${host}:${url.port || "5432"}/${decodeURIComponent(url.pathname.replace(/^\//, ""))}`;
  };
  return key(a) === key(b);
}

/**
 * テスト用のDBのURL。環境変数の TEST_DATABASE_URL、無ければ .env の TEST_DATABASE_URL。どちらも無ければ null。
 * .env の DATABASE_URL（アプリ用のDB）と同じDBを指していたら、間違いとして止める
 */
export function resolveTestDatabaseUrl(env: Record<string, string | undefined>, dotEnv: Record<string, string>): string | null {
  const url = env.TEST_DATABASE_URL || dotEnv.TEST_DATABASE_URL || null;
  if (url === null) return null;
  const appUrl = dotEnv.DATABASE_URL;
  if (appUrl && sameDatabase(url, appUrl)) {
    throw new Error(`TEST_DATABASE_URL が .env の DATABASE_URL（アプリ用のDB）と同じDBを指しています。テスト専用のDBを指定してください（${TEST_DATABASE_HELP}）`);
  }
  return url;
}
