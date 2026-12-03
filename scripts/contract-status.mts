/**
 * 契約のエンドポイントごとに、実装済みかどうかを表示する（タスクの進み具合の確認用）。
 *   npm run contract:status
 */
import path from "node:path";
import { implementationStatus, scanRouteExports } from "@/contracts/route-scan";

const root = path.resolve(import.meta.dirname, "..");
const rows = implementationStatus(scanRouteExports(root));
const label = (r: (typeof rows)[number]) => (r.implemented ? "✅ 実装済み" : "⬜ 未実装  ");
for (const r of rows) {
  console.log(`${label(r)} ${r.method.padEnd(6)} ${r.path.padEnd(48)} ${r.id}`);
}
const done = rows.filter((r) => r.implemented).length;
console.log(`\n実装済み ${done}/${rows.length}`);
