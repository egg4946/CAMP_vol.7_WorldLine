/**
 * テスト用のDB（TEST_DATABASE_URL）を用意する：DBが無ければ作り、マイグレーションを当てる。
 * 何度実行してもよい（既にあれば作らず、未適用のマイグレーションだけ当てる）。
 *
 *   npm run db:test:prepare
 *
 * TEST_DATABASE_URL は環境変数、無ければ .env から読む。アプリ用のDB（.env の DATABASE_URL）と同じなら止める。
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import pg from "pg";
import { readDotEnv, resolveTestDatabaseUrl, TEST_DATABASE_HELP } from "../src/server/testing/test-database";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

let testUrl: string | null;
try {
  testUrl = resolveTestDatabaseUrl(process.env, readDotEnv(path.resolve(process.cwd(), ".env")));
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
if (testUrl === null) fail(`TEST_DATABASE_URL を .env に書いてください（.env.example・${TEST_DATABASE_HELP}）`);

const url = new URL(testUrl);
const name = decodeURIComponent(url.pathname.replace(/^\//, ""));
if (!name) fail("TEST_DATABASE_URL にDB名がありません");

// DBの作成は、同じサーバーの postgres（管理用のDB）につないで行う
const admin = new URL(testUrl);
admin.pathname = "/postgres";
const client = new pg.Client({ connectionString: admin.toString() });
try {
  await client.connect();
  const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
  if (exists.rowCount === 0) {
    await client.query(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
    console.log(`テスト用のDB ${name} を作りました`);
  } else {
    console.log(`テスト用のDB ${name} はあります`);
  }
} catch (error) {
  fail(`テスト用のDBを作れませんでした（${error instanceof Error ? error.message : String(error)}）。npm run db:up でPostgreSQLを起動しているか確かめてください`);
} finally {
  await client.end().catch(() => {});
}

// マイグレーションはテスト用のDBに当てる（prisma.config.ts は DATABASE_URL を読む。環境変数が .env より優先される）
const result = spawnSync("npx", ["prisma", "migrate", "deploy"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, DATABASE_URL: testUrl },
});
process.exit(result.status ?? 1);
