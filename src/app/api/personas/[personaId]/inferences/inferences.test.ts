/**
 * B-4：AIによる人物像の推測（inferPersonaFacts）。
 * AIは差し替える（.env が groq でも本物のLLMを呼ばない）。DBは本物を使う。
 */
// テストの道具を最初に読み込む（テスト用のDBが無いとき、@/server/db より先にここで止めるため）
import { actAs, newPlayerWithPersona, routeContext } from "@/server/testing/api";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Persona } from "@/contracts/schemas";
import { AiError } from "@/server/ai/errors";
import { MockWorldLineAi } from "@/server/ai/mock";
import type { WorldLineAi } from "@/server/ai/port";
import { prisma } from "@/server/db";
import { nextFactTimes } from "@/server/persona";
import { POST } from "./route";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));
vi.mock("next/headers", async () => {
  const { cookieJar } = await import("@/server/testing/cookie-jar");
  return { cookies: async () => cookieJar };
});
const fake = vi.hoisted(() => ({ ai: null as unknown }));
vi.mock("@/server/ai/provider", () => ({ getWorldLineAi: () => fake.ai }));

let infer: ReturnType<typeof vi.fn<WorldLineAi["inferPersonaFacts"]>>;
beforeEach(() => {
  infer = vi.fn<WorldLineAi["inferPersonaFacts"]>();
  fake.ai = { inferPersonaFacts: infer };
});

afterAll(async () => {
  await prisma.$disconnect();
});

/**
 * 別の接続（pid）が持っているロックを、ほかの接続が待ち始めるまで待つ。待ち始めなければ失敗する
 * （pg_blocking_pids：その接続を止めている接続の一覧）
 */
async function waitUntilBlockedBy(pid: number, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
    if (waiting > 0) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("推測がロックを待ち始めませんでした（ロックを取っていない可能性があります）");
}

async function inferFor(personaId: string, init: RequestInit = {}) {
  const req = new Request(`http://localhost/api/personas/${personaId}/inferences`, { method: "POST", ...init });
  const res = await POST(req, routeContext({ personaId }));
  return { res, json: await res.json() };
}

describe("inferPersonaFacts", () => {
  it("AIの推測を未確認の項目（source=ai_inference, status=unconfirmed）として追加し、人物像を返す", async () => {
    const { persona } = await newPlayerWithPersona();
    await prisma.personaFact.create({ data: { personaId: persona.id, category: "basic", content: "東京に住んでいる", source: "USER", status: "CONFIRMED" } });
    infer.mockResolvedValue({ facts: [{ category: "tendency", content: "慎重に決める" }, { category: "daily", content: "夜型の生活" }] });

    const { res, json } = await inferFor(persona.id);
    expect(res.status).toBe(200);
    const updated = Persona.parse(json);
    expect(updated.facts.map(({ content, source, status }) => ({ content, source, status }))).toEqual([
      { content: "東京に住んでいる", source: "user", status: "confirmed" },
      { content: "慎重に決める", source: "ai_inference", status: "unconfirmed" },
      { content: "夜型の生活", source: "ai_inference", status: "unconfirmed" },
    ]);
  });

  it("AIには否定した項目も渡し（推測しない内容として）、切断の signal も渡す", async () => {
    const { persona } = await newPlayerWithPersona();
    await prisma.personaFact.create({ data: { personaId: persona.id, category: "daily", content: "夜型の生活", source: "AI_INFERENCE", status: "REJECTED" } });
    infer.mockResolvedValue({ facts: [] });
    const controller = new AbortController();

    await inferFor(persona.id, { signal: controller.signal });
    const input = infer.mock.calls[0][0];
    expect(input.persona.id).toBe(persona.id);
    expect(input.persona.facts).toEqual([expect.objectContaining({ content: "夜型の生活", status: "rejected" })]);
    expect(input.signal).toBeInstanceOf(AbortSignal);
    controller.abort();
    expect(input.signal?.aborted).toBe(true);
  });

  it("否定した項目・既にある項目と同じ内容、空白だけ、同じ応答の中の重複は保存しない", async () => {
    const { persona } = await newPlayerWithPersona();
    await prisma.personaFact.createMany({
      data: [
        { personaId: persona.id, category: "daily", content: "夜型の生活", source: "AI_INFERENCE", status: "REJECTED" },
        { personaId: persona.id, category: "value", content: "自由を大切にしている", source: "USER", status: "CONFIRMED" },
      ],
    });
    infer.mockResolvedValue({
      facts: [
        { category: "daily", content: " 夜型の生活 " },
        { category: "value", content: "自由を大切にしている" },
        { category: "basic", content: "   " },
        { category: "tendency", content: "慎重に決める" },
        { category: "tendency", content: "慎重に決める" },
      ],
    });
    const { json } = await inferFor(persona.id);
    const added = Persona.parse(json).facts.filter((f) => f.source === "ai_inference" && f.status === "unconfirmed");
    expect(added.map((f) => f.content)).toEqual(["慎重に決める"]);
    expect(await prisma.personaFact.count({ where: { personaId: persona.id } })).toBe(3);
  });

  it("他のプレイヤーの人物像・Cookie無しは 404 NOT_FOUND（AIを呼ばない）", async () => {
    const { persona } = await newPlayerWithPersona();
    const other = await prisma.player.create({ data: {} });
    for (const as of [other.id, null]) {
      actAs(as);
      const { res, json } = await inferFor(persona.id);
      expect(res.status).toBe(404);
      expect(json.error.code).toBe("NOT_FOUND");
    }
    expect(infer).not.toHaveBeenCalled();
  });

  it("AIのエラーはコードのまま返し、何も保存しない", async () => {
    const { persona } = await newPlayerWithPersona();
    for (const [code, status] of [
      ["AI_BUSY", 429],
      ["AI_TIMEOUT", 504],
      ["AI_UNAVAILABLE", 503],
      ["AI_INVALID_OUTPUT", 502],
    ] as const) {
      infer.mockRejectedValueOnce(new AiError(code, "AIのエラー"));
      const { res, json } = await inferFor(persona.id);
      expect(res.status).toBe(status);
      expect(json.error.code).toBe(code);
    }
    expect(await prisma.personaFact.count({ where: { personaId: persona.id } })).toBe(0);
  });

  it("AI_PROVIDER=mock の実装でも動き、2回目は同じ項目を増やさない", async () => {
    fake.ai = new MockWorldLineAi(0);
    const { persona } = await newPlayerWithPersona();
    const first = Persona.parse((await inferFor(persona.id)).json);
    expect(first.facts.length).toBeGreaterThan(0);
    const second = Persona.parse((await inferFor(persona.id)).json);
    const contents = second.facts.map((f) => f.content);
    expect(new Set(contents).size).toBe(contents.length);
  });
});

describe("人物像の updatedAt", () => {
  async function updatedAtOf(personaId: string) {
    return (await prisma.persona.findUniqueOrThrow({ where: { id: personaId } })).updatedAt.getTime();
  }

  it("項目が増えたら人物像の updatedAt も進み、何も増えなければ変えない", async () => {
    const { persona } = await newPlayerWithPersona();
    const created = await updatedAtOf(persona.id);
    infer.mockResolvedValue({ facts: [{ category: "tendency", content: "慎重に決める" }] });
    const added = Persona.parse((await inferFor(persona.id)).json);
    const afterAdd = await updatedAtOf(persona.id);
    expect(afterAdd).toBeGreaterThan(created);
    expect(new Date(added.updatedAt).getTime()).toBe(afterAdd);

    // 2回目は同じ内容しか返らない（何も増えない）
    await inferFor(persona.id);
    expect(await updatedAtOf(persona.id)).toBe(afterAdd);
  });

  it("AIが失敗したら updatedAt も変えない", async () => {
    const { persona } = await newPlayerWithPersona();
    const before = await updatedAtOf(persona.id);
    infer.mockRejectedValue(new AiError("AI_BUSY", "混雑"));
    expect((await inferFor(persona.id)).res.status).toBe(429);
    expect(await updatedAtOf(persona.id)).toBe(before);
  });
});

describe("悪用への備え", () => {
  // 本文の無いAPIなので Content-Type の検査（route.ts）は効かない。別サイトからのPOSTを防いでいるのは、
  // Cookie の SameSite=Lax（別サイトからのPOSTには Cookie が付かない）。ここでは「Cookie が無ければAIを呼ばない」ことを確かめる
  it("Cookie の付かないPOST（別サイトのフォームなど）は 404 で、AIを呼ばない（AIの利用枠を使わせない）", async () => {
    const { persona } = await newPlayerWithPersona();
    actAs(null);
    const req = new Request(`http://localhost/api/personas/${persona.id}/inferences`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "x=y",
    });
    const res = await POST(req, routeContext({ personaId: persona.id }));
    expect(res.status).toBe(404);
    expect(infer).not.toHaveBeenCalled();
  });

  it("AIを待つ間に同じ項目が保存されたら（同時の推測・本人の追加）、保存を待って読み直し、同じ項目を2回保存しない", async () => {
    const { persona } = await newPlayerWithPersona();
    infer.mockResolvedValue({ facts: [{ category: "tendency", content: "慎重に決める" }] });
    let inference: Promise<{ res: Response; json: unknown }> | undefined;
    // 別の処理が人物像をロックして、同じ項目を保存している最中に、推測の保存が始まる状況を作る
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM personas WHERE id = ${persona.id} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      inference = inferFor(persona.id);
      // 決まった時間眠らせず、推測がこのロックを待ち始めたことをDBで確かめてから保存する。
      // ロックが無いと推測は待たずに終わるので、ここで「待ち始めない」として失敗する
      await waitUntilBlockedBy(pid);
      await tx.personaFact.create({ data: { personaId: persona.id, category: "tendency", content: "慎重に決める", source: "USER", status: "CONFIRMED" } });
    });
    expect((await inference!).res.status).toBe(200);
    const rows = await prisma.personaFact.findMany({ where: { personaId: persona.id, content: "慎重に決める" } });
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("USER");
  });

  it("AIを待つ間に持ち主でなくなった人物像には保存しない（持ち主の確認とロックの間に隙間を作らない）", async () => {
    const { persona } = await newPlayerWithPersona();
    const other = await prisma.player.create({ data: {} });
    // 今は持ち主を変えるAPIは無いが、DBの上で起きたとしても保存しないことを確かめる
    infer.mockImplementation(async () => {
      await prisma.persona.update({ where: { id: persona.id }, data: { playerId: other.id } });
      return { facts: [{ category: "tendency", content: "慎重に決める" }] };
    });
    const { res, json } = await inferFor(persona.id);
    expect(res.status).toBe(404);
    expect((json as { error: { code: string } }).error.code).toBe("NOT_FOUND");
    expect(await prisma.personaFact.count({ where: { personaId: persona.id } })).toBe(0);
  });

  it("同じ人物像の推測が同時に2つ届いても、どちらも成功する", async () => {
    const { persona } = await newPlayerWithPersona();
    infer.mockResolvedValue({ facts: [{ category: "tendency", content: "慎重に決める" }, { category: "daily", content: "夜型の生活" }] });
    const [a, b] = await Promise.all([inferFor(persona.id), inferFor(persona.id)]);
    expect([a.res.status, b.res.status]).toEqual([200, 200]);
    const rows = await prisma.personaFact.findMany({ where: { personaId: persona.id } });
    expect(rows.map((r) => r.content).sort()).toEqual(["夜型の生活", "慎重に決める"].sort());
  });
});

describe("nextFactTimes", () => {
  it("既にある項目より後で、渡した順に1ミリ秒ずつずらす", () => {
    const now = new Date("2026-12-07T00:00:00.000Z");
    expect(nextFactTimes([], 2, now).map((d) => d.toISOString())).toEqual(["2026-12-07T00:00:00.000Z", "2026-12-07T00:00:00.001Z"]);
    // DBの時計が進んでいても、既にある項目より前にはしない
    const later = [{ createdAt: new Date("2026-12-07T00:00:05.000Z") }];
    expect(nextFactTimes(later, 1, now)[0].toISOString()).toBe("2026-12-07T00:00:05.001Z");
  });
});
