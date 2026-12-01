import { defineConfig } from "prisma/config";
import "dotenv/config";

// prisma generate はDB接続不要なので、未設定時はダミーURLで通す（CIのgenerate用）
const databaseUrl =
  process.env.DATABASE_URL ?? "postgresql://placeholder:placeholder@127.0.0.1:5432/placeholder";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: databaseUrl,
  },
});
