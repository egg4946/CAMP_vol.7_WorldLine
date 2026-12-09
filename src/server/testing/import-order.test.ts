/**
 * テストの道具（testing/api）を、@/server/player より先に読み込んでも動くこと（PR #9 のレビュー 3）。
 * 以前は testing/api と player が next/headers の置き換えを通して互いに読み込み合い、
 * この順番だと cookies() が未定義を返して 500 になっていた
 */
import { actAs, issuedPlayerId, jsonRequest } from "@/server/testing/api";
import { afterAll, expect, it, vi } from "vitest";
import { POST } from "@/app/api/personas/route";
import { prisma } from "@/server/db";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));
vi.mock("next/headers", async () => {
  const { cookieJar } = await import("@/server/testing/cookie-jar");
  return { cookies: async () => cookieJar };
});

afterAll(async () => {
  await prisma.$disconnect();
});

it("testing/api を先に読み込んでも、Cookieの置き換えが効く", async () => {
  actAs(null);
  const res = await POST(jsonRequest("POST", "/api/personas", { occupation: "大学生", interests: ["ゲーム"], values: ["自由"] }));
  expect(res.status).toBe(201);
  expect(issuedPlayerId()).toBeDefined();
});
