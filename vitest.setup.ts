/**
 * テストの前処理。DBを使うテスト（APIの実装）のために、.env から DATABASE_URL だけを読む。
 * .env を丸ごと読むと AI_PROVIDER や AI_REASONING_EFFORT などがテストに漏れ、
 * 環境変数の既定値を確かめるテストが手元の設定で落ちるため、ほかの項目は読まない。
 * CIでは環境変数で渡すので、既にあれば上書きしない。
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "dotenv";

const envFile = path.resolve(import.meta.dirname, ".env");
if (process.env.DATABASE_URL === undefined && existsSync(envFile)) {
  const url = parse(readFileSync(envFile)).DATABASE_URL;
  if (url) process.env.DATABASE_URL = url;
}
