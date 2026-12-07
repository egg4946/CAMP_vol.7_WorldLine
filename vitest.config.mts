import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      // "server-only" はNext.jsのサーバー以外で読み込むと例外を投げるので、テストでは空のモジュールにする
      "server-only": path.resolve(import.meta.dirname, "node_modules/server-only/empty.js"),
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // DBを使うテスト（APIの実装）のために .env の DATABASE_URL を読む（CIでは環境変数で渡すので、既にあれば上書きしない）
    setupFiles: ["dotenv/config"],
  },
});
