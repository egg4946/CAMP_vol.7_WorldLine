/**
 * テストの前処理：テストが使うDBを決める。
 * テストはプレイヤーや人物像を作って消さないので、アプリ用のDB（DATABASE_URL）は使わない。
 * テスト用のDBは TEST_DATABASE_URL（環境変数、無ければ .env）で指定し、それを DATABASE_URL に入れる。
 * 無ければ DATABASE_URL は空のままで、DBを使わないテストだけが動く（DBを使うテストは src/server/testing/api.ts で止まる）。
 * .env のほかの項目（AI_PROVIDER など）は読まない（環境変数の既定値を確かめるテストが、手元の設定で落ちないように）。
 */
import path from "node:path";
import { readDotEnv, resolveTestDatabaseUrl } from "./src/server/testing/test-database";

// 環境変数や .env の DATABASE_URL（アプリ用のDB）をテストに持ち込まない
delete process.env.DATABASE_URL;

const testUrl = resolveTestDatabaseUrl(process.env, readDotEnv(path.resolve(import.meta.dirname, ".env")));
if (testUrl !== null) {
  process.env.TEST_DATABASE_URL = testUrl;
  process.env.DATABASE_URL = testUrl;
}
