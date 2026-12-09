/** テスト用のDBの決め方（PR #9 のレビュー 2）。DBは使わない */
import { describe, expect, it } from "vitest";
import { resolveTestDatabaseUrl, sameDatabase } from "./test-database";

const APP = "postgresql://worldline:pw@127.0.0.1:5433/worldline?sslmode=disable";
const TEST = "postgresql://worldline:pw@127.0.0.1:5433/worldline_test?sslmode=disable";

describe("resolveTestDatabaseUrl", () => {
  it("環境変数の TEST_DATABASE_URL を優先し、無ければ .env の TEST_DATABASE_URL", () => {
    expect(resolveTestDatabaseUrl({ TEST_DATABASE_URL: TEST }, { TEST_DATABASE_URL: "postgresql://x@h:1/other" })).toBe(TEST);
    expect(resolveTestDatabaseUrl({}, { DATABASE_URL: APP, TEST_DATABASE_URL: TEST })).toBe(TEST);
  });

  it("DATABASE_URL にはフォールバックしない（環境変数にも .env にも DATABASE_URL しか無ければ null）", () => {
    expect(resolveTestDatabaseUrl({ DATABASE_URL: APP }, { DATABASE_URL: APP })).toBeNull();
    expect(resolveTestDatabaseUrl({ TEST_DATABASE_URL: "" }, {})).toBeNull();
  });

  it(".env の DATABASE_URL（アプリ用のDB）と同じDBなら止める", () => {
    expect(() => resolveTestDatabaseUrl({}, { DATABASE_URL: APP, TEST_DATABASE_URL: APP })).toThrow("アプリ用のDB");
    // 書き方が違っても同じDBなら止める
    expect(() =>
      resolveTestDatabaseUrl({ TEST_DATABASE_URL: "postgresql://worldline:pw@localhost:5433/worldline" }, { DATABASE_URL: APP }),
    ).toThrow("アプリ用のDB");
  });

  it("CIのように .env が無く、環境変数の DATABASE_URL と TEST_DATABASE_URL が同じでもよい（アプリを動かさないテスト専用のDB）", () => {
    expect(resolveTestDatabaseUrl({ DATABASE_URL: TEST, TEST_DATABASE_URL: TEST }, {})).toBe(TEST);
  });
});

describe("sameDatabase", () => {
  it("ホスト・ポート・DB名で比べる", () => {
    expect(sameDatabase(APP, "postgresql://other:x@localhost:5433/worldline")).toBe(true);
    expect(sameDatabase(APP, TEST)).toBe(false);
    expect(sameDatabase(APP, "postgresql://worldline:pw@127.0.0.1:5432/worldline")).toBe(false);
  });
});
