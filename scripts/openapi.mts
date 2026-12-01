/**
 * docs/openapi.json を契約（src/contracts/endpoints.ts）から生成する。
 *   npm run openapi        … 生成して書き込む
 *   npm run openapi:check  … 書き込まずに比較し、古ければ失敗する（CI用）
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { serializeOpenApiDocument } from "@/contracts/openapi";

const target = path.resolve(import.meta.dirname, "../docs/openapi.json");
const generated = serializeOpenApiDocument();
const check = process.argv.includes("--check");

if (check) {
  const current = await readFile(target, "utf8").catch(() => "");
  if (current.replace(/\r\n/g, "\n") !== generated) {
    console.error("docs/openapi.json が契約（src/contracts）と一致しません。npm run openapi を実行してコミットしてください。");
    process.exit(1);
  }
  console.log("docs/openapi.json は最新です。");
} else {
  await writeFile(target, generated, "utf8");
  console.log(`生成しました: ${path.relative(process.cwd(), target)}`);
}
