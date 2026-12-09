/**
 * B-3：人物像の項目の追加と、確認・否定・修正（createPersonaFact / updatePersonaFact）。
 * DBは本物を使う。テストごとに新しいプレイヤーを作り、そのプレイヤーのデータだけを見る。
 */
// テストの道具を最初に読み込む（テスト用のDBが無いとき、@/server/db より先にここで止めるため）
import { actAs, jsonRequest, newPlayerWithPersona, routeContext } from "@/server/testing/api";
import { afterAll, describe, expect, it, vi } from "vitest";
import { PersonaFact } from "@/contracts/schemas";
import { prisma } from "@/server/db";
import { GET as getCurrent } from "../../current/route";
import { PATCH } from "./[factId]/route";
import { POST } from "./route";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));
vi.mock("next/headers", async () => {
  const { cookieJar } = await import("@/server/testing/cookie-jar");
  return { cookies: async () => cookieJar };
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function addFact(personaId: string, body: unknown) {
  const res = await POST(jsonRequest("POST", `/api/personas/${personaId}/facts`, body), routeContext({ personaId }));
  return { res, json: await res.json() };
}

async function updateFact(personaId: string, factId: string, body: unknown) {
  const res = await PATCH(jsonRequest("PATCH", `/api/personas/${personaId}/facts/${factId}`, body), routeContext({ personaId, factId }));
  return { res, json: await res.json() };
}

/** AIの推測（未確認）の項目をDBに直接作る（inferPersonaFacts の代わり） */
async function aiFact(personaId: string, content = "夜型の生活") {
  return prisma.personaFact.create({ data: { personaId, category: "daily", content, source: "AI_INFERENCE", status: "UNCONFIRMED" } });
}

describe("createPersonaFact", () => {
  it("本人の追加は source=user, status=confirmed で保存し、201で返す。人物像にも載る", async () => {
    const { persona } = await newPlayerWithPersona();
    const { res, json } = await addFact(persona.id, { category: "ability", content: "  英語が話せる  " });
    expect(res.status).toBe(201);
    const fact = PersonaFact.parse(json);
    expect(fact).toMatchObject({ category: "ability", content: "英語が話せる", source: "user", status: "confirmed" });

    const current = await (await getCurrent(jsonRequest("GET", "/api/personas/current"))).json();
    expect(current.facts).toEqual([fact]);
  });

  it("他のプレイヤーの人物像・Cookie無し・存在しない人物像は 404 NOT_FOUND（追加しない）", async () => {
    const { persona } = await newPlayerWithPersona();
    const other = await prisma.player.create({ data: {} });
    for (const as of [other.id, null]) {
      actAs(as);
      const { res, json } = await addFact(persona.id, { category: "basic", content: "x" });
      expect(res.status).toBe(404);
      expect(json.error.code).toBe("NOT_FOUND");
    }
    expect(await prisma.personaFact.count({ where: { personaId: persona.id } })).toBe(0);
    await newPlayerWithPersona();
    expect((await addFact("no-such-persona", { category: "basic", content: "x" })).res.status).toBe(404);
  });

  it("契約に合わない入力は 400（未知の区分・空の内容・未知の項目）", async () => {
    const { persona } = await newPlayerWithPersona();
    for (const body of [{ category: "secret", content: "x" }, { category: "basic", content: "  " }, { category: "basic", content: "x", source: "ai_inference" }]) {
      const { res, json } = await addFact(persona.id, body);
      expect(res.status).toBe(400);
      expect(json.error.code).toBe("VALIDATION_ERROR");
    }
  });
});

describe("updatePersonaFact", () => {
  it("confirm：AIの推測を「合っている」にする（source は ai_inference のまま）", async () => {
    const { persona } = await newPlayerWithPersona();
    const fact = await aiFact(persona.id);
    const { res, json } = await updateFact(persona.id, fact.id, { action: "confirm" });
    expect(res.status).toBe(200);
    expect(PersonaFact.parse(json)).toEqual({ id: fact.id, category: "daily", content: "夜型の生活", source: "ai_inference", status: "confirmed" });
  });

  it("reject：「違う」にする。項目は消さずに残す（再び推測させないため）", async () => {
    const { persona } = await newPlayerWithPersona();
    const fact = await aiFact(persona.id);
    const { json } = await updateFact(persona.id, fact.id, { action: "reject" });
    expect(json).toMatchObject({ id: fact.id, content: "夜型の生活", status: "rejected", source: "ai_inference" });
    expect(await prisma.personaFact.findUnique({ where: { id: fact.id } })).not.toBeNull();
  });

  it("edit：内容を書き換え、本人の入力（source=user, status=confirmed）にする", async () => {
    const { persona } = await newPlayerWithPersona();
    const fact = await aiFact(persona.id);
    const { json } = await updateFact(persona.id, fact.id, { action: "edit", content: " 朝型の生活 " });
    expect(json).toEqual({ id: fact.id, category: "daily", content: "朝型の生活", source: "user", status: "confirmed" });
  });

  it("否定した項目も、あとから確認し直せる", async () => {
    const { persona } = await newPlayerWithPersona();
    const fact = await aiFact(persona.id);
    await updateFact(persona.id, fact.id, { action: "reject" });
    expect((await updateFact(persona.id, fact.id, { action: "confirm" })).json.status).toBe("confirmed");
  });

  it("他のプレイヤーの項目・別の人物像の項目・存在しない項目は 404（変えない）", async () => {
    const mine = await newPlayerWithPersona();
    const myFact = await aiFact(mine.persona.id);
    const theirs = await newPlayerWithPersona();
    const theirFact = await aiFact(theirs.persona.id);

    // 自分の人物像のパスで、他人の項目IDを指定しても変えられない
    expect((await updateFact(theirs.persona.id, myFact.id, { action: "reject" })).res.status).toBe(404);
    // 他人の人物像は指定できない
    expect((await updateFact(mine.persona.id, myFact.id, { action: "reject" })).res.status).toBe(404);
    expect((await updateFact(theirs.persona.id, "no-such-fact", { action: "reject" })).res.status).toBe(404);
    actAs(null);
    expect((await updateFact(theirs.persona.id, theirFact.id, { action: "reject" })).res.status).toBe(404);

    const rows = await prisma.personaFact.findMany({ where: { id: { in: [myFact.id, theirFact.id] } } });
    expect(rows.map((r) => r.status)).toEqual(["UNCONFIRMED", "UNCONFIRMED"]);
  });

  it("操作が契約に合わなければ 400（未知の操作・edit に内容が無い・confirm に余分な項目）", async () => {
    const { persona } = await newPlayerWithPersona();
    const fact = await aiFact(persona.id);
    for (const body of [{ action: "delete" }, { action: "edit" }, { action: "confirm", content: "x" }]) {
      const { res, json } = await updateFact(persona.id, fact.id, body);
      expect(res.status).toBe(400);
      expect(json.error.code).toBe("VALIDATION_ERROR");
    }
  });
});

describe("人物像の updatedAt", () => {
  async function updatedAtOf(personaId: string) {
    return (await prisma.persona.findUniqueOrThrow({ where: { id: personaId } })).updatedAt.getTime();
  }

  it("項目を追加・変更したら、人物像の updatedAt も進む（項目は人物像の一部）", async () => {
    const { persona } = await newPlayerWithPersona();
    const created = await updatedAtOf(persona.id);
    const { json } = await addFact(persona.id, { category: "basic", content: "東京に住んでいる" });
    const afterAdd = await updatedAtOf(persona.id);
    expect(afterAdd).toBeGreaterThan(created);
    await updateFact(persona.id, json.id, { action: "edit", content: "大阪に住んでいる" });
    expect(await updatedAtOf(persona.id)).toBeGreaterThan(afterAdd);
  });

  it("失敗したリクエストは何も変えない（存在しない項目・他人の人物像）", async () => {
    const { persona } = await newPlayerWithPersona();
    const before = await updatedAtOf(persona.id);
    expect((await updateFact(persona.id, "no-such-fact", { action: "confirm" })).res.status).toBe(404);
    actAs((await prisma.player.create({ data: {} })).id);
    expect((await addFact(persona.id, { category: "basic", content: "x" })).res.status).toBe(404);
    expect(await updatedAtOf(persona.id)).toBe(before);
    expect(await prisma.personaFact.count({ where: { personaId: persona.id } })).toBe(0);
  });
});
