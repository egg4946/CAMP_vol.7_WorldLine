import { describe, expect, it } from "vitest";
import type { EndpointDefinition } from "@/contracts/endpoint";
import { endpoints } from "@/contracts/endpoints";
import type { Persona } from "@/contracts/schemas";
import type { z } from "zod";
import { ApiClientError } from "@/lib/api/client";
import { mergeOverlay, ScreenApiUnavailableError } from "./index";
import { collect, F_IDS, P_IDS, PROFILE, setupApi, W_IDS } from "./test-helpers";

type PersonaT = z.infer<typeof Persona>;

const NOW = "2026-12-06T10:00:00.000Z";

function realPersona(overrides: Partial<PersonaT> = {}): PersonaT {
  return {
    id: "real-persona-1",
    occupation: "大学生",
    interests: ["ゲーム"],
    values: ["自由"],
    dailyLife: "",
    facts: [{ id: "real-fact-1", category: "basic", content: "大学生", source: "user", status: "confirmed" }],
    storyPreference: { realism: 70, surprise: 50, conflict: 40 },
    people: [{ id: "p1", nickname: "タク", relation: "friend", note: "お調子者" }],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** 本物の P（getCurrentPersona・createPersona・updatePersona）だけを返す偽の callApi */
function realP(persona: PersonaT = realPersona()) {
  return async (endpoint: EndpointDefinition) => {
    if (P_IDS.includes(endpoint.id as never)) return persona;
    throw new Error(`想定外の本物の呼び出し：${endpoint.id}`);
  };
}

const REQUEST_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

describe("窓口", () => {
  it("グループが real なら real.callApi を契約のエンドポイントで呼び、固定データを使わない", async () => {
    const persona = realPersona();
    const ctx = setupApi({ available: P_IDS, callApi: realP(persona) });
    await expect(ctx.api.getCurrentPersona()).resolves.toEqual(persona);
    expect(ctx.realCall).toHaveBeenCalledTimes(1);
    expect(ctx.realCall.mock.calls[0][0]).toBe(endpoints.getCurrentPersona);
    expect(ctx.session.get("wl.fake.state")).toBeNull();
  });

  it("real のときは params と body と signal を渡す", async () => {
    const ctx = setupApi({ available: P_IDS, callApi: realP() });
    const signal = new AbortController().signal;
    await ctx.api.updatePersona("real-persona-1", { occupation: "会社員" }, signal);
    expect(ctx.realCall.mock.calls[0][0]).toBe(endpoints.updatePersona);
    expect(ctx.realCall.mock.calls[0][1]).toEqual({ params: { personaId: "real-persona-1" }, body: { occupation: "会社員" }, signal });
  });

  it("W が real で T が planned なら advanceWorldNode は ScreenApiUnavailableError、固定データのターンは作られない", async () => {
    const ctx = setupApi({ available: [...P_IDS, ...W_IDS] });
    const { events, error } = await collect(
      ctx.api.advanceWorldNode({ worldId: "w1", nodeId: "n1", body: { requestId: REQUEST_ID, action: { type: "free_text", text: "走る" } } }),
    );
    expect(events).toEqual([]);
    expect(error).toBeInstanceOf(ScreenApiUnavailableError);
    expect((error as Error).message).toBe("この機能は準備中です。");
    expect(ctx.realStream).not.toHaveBeenCalled();
    expect(ctx.session.get("wl.fake.state")).toBeNull();
    expect(ctx.api.apiModeOf("advanceWorldNode")).toBe("unavailable");
  });

  it("T が real なら real.streamApi の結果をそのまま流す", async () => {
    const ctx = setupApi({
      available: [...P_IDS, ...W_IDS, "advanceWorldNode"],
      streamApi: async function* () {
        yield { type: "simulating" };
      },
    });
    const { events } = await collect(
      ctx.api.advanceWorldNode({ worldId: "w1", nodeId: "n1", body: { requestId: REQUEST_ID, action: { type: "free_text", text: "走る" } } }),
    );
    expect(events).toEqual([{ type: "simulating" }]);
    expect(ctx.realStream.mock.calls[0][0]).toBe(endpoints.advanceWorldNode);
  });

  it("production では planned のグループは ScreenApiUnavailableError", async () => {
    const ctx = setupApi({ production: true });
    await expect(ctx.api.getCurrentPersona()).rejects.toBeInstanceOf(ScreenApiUnavailableError);
    await expect(ctx.api.listWorlds()).rejects.toBeInstanceOf(ScreenApiUnavailableError);
    expect(ctx.api.apiModeOf("createPersona")).toBe("unavailable");
  });

  it("apiModeOf はストレージにも URL にも書かない（importFakeSettings を呼ばない）", () => {
    const ctx = setupApi();
    const writes: string[] = [];
    const set = ctx.session.set;
    ctx.session.set = (k, v) => {
      writes.push(k);
      set(k, v);
    };
    expect(ctx.api.apiModeOf("getWorld")).toBe("fake");
    expect(ctx.importFakeSettings).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it("apiModeOf は保存済みの forceFake を読む", () => {
    const ctx = setupApi({ available: P_IDS });
    expect(ctx.api.apiModeOf("getCurrentPersona")).toBe("real");
    ctx.fakeError("?fake-api=all");
    expect(ctx.api.apiModeOf("getCurrentPersona")).toBe("fake");
  });

  it("リクエストの関数は先頭で importFakeSettings を1回呼ぶ", async () => {
    const ctx = setupApi();
    const persona = await ctx.api.createPersona(PROFILE);
    expect(ctx.importFakeSettings).toHaveBeenCalledTimes(1);
    await ctx.api.createWorldSetup({ personaId: persona.id, premise: "もしも" });
    expect(ctx.importFakeSettings).toHaveBeenCalledTimes(2);
    const gen = ctx.api.advanceWorldNode({ worldId: "x", nodeId: "y", body: { requestId: REQUEST_ID, action: { type: "free_text", text: "a" } } });
    await collect(gen);
    expect(ctx.importFakeSettings).toHaveBeenCalledTimes(3);
  });

  it("forceFake の取り込みはモードを決める前に行う", async () => {
    const ctx = setupApi({ available: P_IDS, callApi: realP() });
    ctx.importFakeSettings.mockImplementation(() => ctx.fakeError("?fake-api=all"));
    await expect(ctx.api.getCurrentPersona()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(ctx.realCall).not.toHaveBeenCalled();
  });

  it("中断された呼び出しは偽のエラーを使わない（開発時の Strict Mode で捨てられた読み込みが消費しない）", async () => {
    const ctx = setupApi();
    ctx.fakeError("?fake-error=AI_BUSY&fake-error-endpoint=getCurrentPersona");
    const controller = new AbortController();
    controller.abort();
    await expect(ctx.api.getCurrentPersona(controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    await expect(ctx.api.getCurrentPersona()).rejects.toMatchObject({ code: "AI_BUSY" });
  });

  it("中断された進める呼び出しも偽のエラーを使わない", async () => {
    const ctx = setupApi();
    ctx.fakeError("?fake-error=AI_BUSY&fake-error-endpoint=advanceWorldNode");
    const controller = new AbortController();
    controller.abort();
    const input = { worldId: "w", nodeId: "n", body: { requestId: crypto.randomUUID(), action: { type: "choice" as const, choiceId: "c" }, timeSkip: "day" as const } };
    const result = await collect(ctx.api.advanceWorldNode(input, controller.signal));
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(ctx.session.get("wl.fake.errors")).not.toBeNull();
  });

  it("偽のエラーは本物の経路では使わない", async () => {
    const ctx = setupApi({ available: P_IDS, callApi: realP() });
    ctx.fakeError("?fake-error=AI_BUSY&fake-error-endpoint=getCurrentPersona");
    await expect(ctx.api.getCurrentPersona()).resolves.toBeTruthy();
    expect(ctx.session.get("wl.fake.errors")).not.toBeNull();
  });
});

describe("窓口（P 本物・F 固定データ）", () => {
  it("inferPersonaFacts の項目が wl.fake.overlay.<personaId> に入り、そのあとの getCurrentPersona（本物の応答は項目0件）の結果に重なる", async () => {
    const ctx = setupApi({ available: P_IDS, callApi: realP(realPersona({ facts: [] })) });
    const inferred = await ctx.api.inferPersonaFacts("real-persona-1");
    expect(inferred.facts).toHaveLength(4);
    expect(ctx.session.get("wl.fake.overlay.real-persona-1")).not.toBeNull();
    const current = await ctx.api.getCurrentPersona();
    expect(current.facts.map((f) => f.id)).toEqual(inferred.facts.map((f) => f.id));
  });

  it("updatePersonaFact で本物の項目を reject すると、重ねた結果では rejected", async () => {
    const ctx = setupApi({ available: P_IDS, callApi: realP() });
    const updated = await ctx.api.updatePersonaFact("real-persona-1", "real-fact-1", { action: "reject" });
    expect(updated.status).toBe("rejected");
    const current = await ctx.api.getCurrentPersona();
    expect(current.facts.find((f) => f.id === "real-fact-1")?.status).toBe("rejected");
  });

  it("createPersonaFact は重ねる側に足し、本物は呼ばない（読むだけ）", async () => {
    const ctx = setupApi({ available: P_IDS, callApi: realP() });
    const fact = await ctx.api.createPersonaFact("real-persona-1", { category: "daily", content: "夜型" });
    expect(fact.source).toBe("user");
    expect(ctx.realCall.mock.calls.every(([e]) => e === endpoints.getCurrentPersona)).toBe(true);
    expect((await ctx.api.getCurrentPersona()).facts.map((f) => f.id)).toContain(fact.id);
  });

  it("違う personaId なら NOT_FOUND", async () => {
    const ctx = setupApi({ available: P_IDS, callApi: realP() });
    await expect(ctx.api.inferPersonaFacts("other")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("F が real になったら重ねない", async () => {
    const ctx = setupApi({ available: P_IDS, callApi: realP(realPersona({ facts: [] })) });
    await ctx.api.inferPersonaFacts("real-persona-1");
    const later = setupApi({ available: [...P_IDS, ...F_IDS], callApi: realP(realPersona({ facts: [] })) });
    for (const key of ["wl.fake.overlay.real-persona-1"]) later.session.set(key, ctx.session.get(key) ?? "");
    expect((await later.api.getCurrentPersona()).facts).toEqual([]);
  });

  it("mergeOverlay は同じ ID を重ねる側で置き換え、新しい項目を足す", () => {
    const persona = realPersona();
    const merged = mergeOverlay(persona, [
      { id: "real-fact-1", category: "basic", content: "大学生", source: "user", status: "rejected" },
      { id: "fake-fact-9", category: "daily", content: "夜型", source: "user", status: "confirmed" },
    ]);
    expect(merged.facts.map((f) => [f.id, f.status])).toEqual([
      ["real-fact-1", "rejected"],
      ["fake-fact-9", "confirmed"],
    ]);
  });
});

describe("窓口（P 本物・W 固定データ）", () => {
  it("本物の getCurrentPersona が身近な人「タク」（id p1）を返すとき、固定データの最初のターンに登場人物 p-p1 がいる", async () => {
    const ctx = setupApi({ available: P_IDS, callApi: realP() });
    const world = await ctx.api.createWorld({ personaId: "real-persona-1", title: "t", premise: "もしも", rules: [{ description: "r" }] });
    const root = await ctx.api.getWorldNode(world.id, world.rootNodeId);
    const taku = root.state.characters.find((c) => c.id === "p-p1");
    expect(taku?.registeredPersonId).toBe("p1");
    expect(taku?.name).toBe("タク");
  });

  it("personaId が本物の人物像と違えば NOT_FOUND", async () => {
    const ctx = setupApi({ available: P_IDS, callApi: realP() });
    await expect(ctx.api.createWorld({ personaId: "other", title: "t", premise: "もしも", rules: [{ description: "r" }] })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(ctx.api.createWorldSetup({ personaId: "other", premise: "もしも" })).rejects.toBeInstanceOf(ApiClientError);
  });

  it("固定データの W が人物像を読むとき、getCurrentPersona 向けの偽のエラーを使わない", async () => {
    const ctx = setupApi();
    const persona = await ctx.api.createPersona(PROFILE);
    ctx.fakeError("?fake-error=NOT_FOUND&fake-error-endpoint=getCurrentPersona");
    await ctx.api.createWorldSetup({ personaId: persona.id, premise: "もしも" });
    await expect(ctx.api.getCurrentPersona()).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
