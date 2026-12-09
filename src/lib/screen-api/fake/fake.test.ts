import { describe, expect, it } from "vitest";
import { Persona, PersonaFact, TurnStreamEvent, WorldDetail, WorldListResponse, WorldNode, WorldSetupProposal } from "@/contracts/schemas";
import { ApiClientError } from "@/lib/api/client";
import { collect, PROFILE, setupApi } from "../test-helpers";

async function startWorld() {
  const ctx = setupApi();
  const persona = await ctx.api.createPersona(PROFILE);
  const world = await ctx.api.createWorld({
    personaId: persona.id,
    title: "10秒の猶予",
    premise: "明日から10秒間だけ時間を止められるようになる",
    rules: [{ description: "1日3回まで" }],
  });
  const root = await ctx.api.getWorldNode(world.id, world.rootNodeId);
  return { ...ctx, persona, world, root };
}

const REQUEST_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

describe("固定データ", () => {
  it("人物像の作成 → 推測 → 提案 → 世界線の作成 → ターンの取得 → 進める、の応答がすべて契約のスキーマを通る", async () => {
    const { api } = setupApi();
    const persona = await api.createPersona(PROFILE);
    expect(Persona.safeParse(persona).success).toBe(true);
    const inferred = await api.inferPersonaFacts(persona.id);
    expect(Persona.safeParse(inferred).success).toBe(true);
    expect(inferred.facts.filter((f) => f.source === "ai_inference" && f.status === "unconfirmed")).toHaveLength(4);
    const fact = await api.createPersonaFact(persona.id, { category: "daily", content: "夜型" });
    expect(PersonaFact.safeParse(fact).success).toBe(true);
    const confirmed = await api.updatePersonaFact(persona.id, inferred.facts[0].id, { action: "confirm" });
    expect(confirmed.status).toBe("confirmed");
    const updated = await api.updatePersona(persona.id, { occupation: "会社員" });
    expect(updated.occupation).toBe("会社員");

    const premise = "明日から10秒間だけ時間を止められるようになる";
    const proposal = await api.createWorldSetup({ personaId: persona.id, premise });
    expect(WorldSetupProposal.safeParse(proposal).success).toBe(true);
    expect(proposal.rules).toHaveLength(3);
    expect(proposal.questions).toHaveLength(2);
    expect(proposal.questions.some((q) => q.allowFreeText)).toBe(true);
    for (const q of proposal.questions) expect(q.options).toHaveLength(3);

    const world = await api.createWorld({
      personaId: persona.id,
      title: proposal.title,
      premise,
      rules: proposal.rules,
      answers: [{ questionText: proposal.questions[0].text, answer: proposal.questions[0].options[0] }],
    });
    expect(WorldDetail.safeParse(world).success).toBe(true);
    expect(WorldListResponse.safeParse(await api.listWorlds()).success).toBe(true);
    expect(WorldDetail.safeParse(await api.getWorld(world.id)).success).toBe(true);

    const root = await api.getWorldNode(world.id, world.rootNodeId);
    expect(WorldNode.safeParse(root).success).toBe(true);
    expect(root.parentId).toBeNull();
    expect(root.turn).toBe(0);
    expect(root.choices).toHaveLength(3);
    expect(new Set(root.choices.map((c) => c.kind))).toEqual(new Set(["persona_aligned", "unexpected"]));
    expect(root.state.characters.some((c) => c.registeredPersonId !== null && c.name === "タク")).toBe(true);
    expect(root.state.characters.some((c) => c.registeredPersonId === null)).toBe(true);

    const { events, error } = await collect(
      api.advanceWorldNode({ worldId: world.id, nodeId: root.id, body: { requestId: REQUEST_ID, action: { type: "choice", choiceId: root.choices[0].id } } }),
    );
    expect(error).toBeNull();
    for (const e of events) expect(TurnStreamEvent.safeParse(e).success).toBe(true);
  });

  it("推測は否定した項目と同じ内容を足さない", async () => {
    const { api } = setupApi();
    const persona = await api.createPersona(PROFILE);
    const first = await api.inferPersonaFacts(persona.id);
    const rejected = first.facts[0];
    await api.updatePersonaFact(persona.id, rejected.id, { action: "reject" });
    const second = await api.inferPersonaFacts(persona.id);
    const sameContent = second.facts.filter((f) => f.content === rejected.content);
    expect(sameContent).toHaveLength(1);
    expect(sameContent[0].status).toBe("rejected");
  });
});

describe("固定データのストリーム", () => {
  it("simulating → action_resolved → … → done の順で、done.node.parentId が元のターン", async () => {
    const { api, world, root } = await startWorld();
    const { events } = await collect(
      api.advanceWorldNode({ worldId: world.id, nodeId: root.id, body: { requestId: REQUEST_ID, action: { type: "choice", choiceId: root.choices[0].id } } }),
    );
    const types = events.map((e) => e.type);
    expect(types[0]).toBe("simulating");
    expect(types[1]).toBe("action_resolved");
    expect(types.at(-1)).toBe("done");
    const deltas = types.filter((t) => t === "narrative_delta").length;
    expect(deltas).toBeGreaterThanOrEqual(6);
    expect(deltas).toBeLessThanOrEqual(10);
    const done = events.at(-1);
    if (done?.type !== "done") throw new Error("done が無い");
    expect(done.node.parentId).toBe(root.id);
    expect(done.node.turn).toBe(1);
    expect(done.node.state.currentDate > root.state.currentDate).toBe(true);
    const narrative = events.flatMap((e) => (e.type === "narrative_delta" ? [e.text] : [])).join("");
    expect(done.node.narrative).toBe(narrative);
    for (const value of Object.values(done.node.state.protagonist.stats)) {
      expect(Number.isInteger(value) && value >= 0 && value <= 100).toBe(true);
    }
    const detail = await api.getWorld(world.id);
    expect(detail.nodes.map((n) => n.id)).toContain(done.node.id);
  });

  it("同じ requestId・同じ内容の再送は done だけ、内容（timeSkip だけ違う）が違えば CONFLICT", async () => {
    const { api, world, root } = await startWorld();
    const body = { requestId: REQUEST_ID, action: { type: "choice" as const, choiceId: root.choices[0].id } };
    const first = await collect(api.advanceWorldNode({ worldId: world.id, nodeId: root.id, body }));
    const again = await collect(api.advanceWorldNode({ worldId: world.id, nodeId: root.id, body: { ...body, timeSkip: "day" } }));
    expect(again.events.map((e) => e.type)).toEqual(["done"]);
    const firstDone = first.events.at(-1);
    const againDone = again.events.at(-1);
    if (firstDone?.type !== "done" || againDone?.type !== "done") throw new Error("done が無い");
    expect(againDone.node.id).toBe(firstDone.node.id);

    const conflict = await collect(api.advanceWorldNode({ worldId: world.id, nodeId: root.id, body: { ...body, timeSkip: "week" } }));
    expect(conflict.events).toEqual([]);
    expect(conflict.error).toBeInstanceOf(ApiClientError);
    expect((conflict.error as ApiClientError).code).toBe("CONFLICT");
  });

  it("元のターンに無い選択肢は CONFLICT、無いターンは NOT_FOUND", async () => {
    const { api, world, root } = await startWorld();
    const bad = await collect(
      api.advanceWorldNode({ worldId: world.id, nodeId: root.id, body: { requestId: REQUEST_ID, action: { type: "choice", choiceId: "nope" } } }),
    );
    expect((bad.error as ApiClientError).code).toBe("CONFLICT");
    const missing = await collect(
      api.advanceWorldNode({ worldId: world.id, nodeId: "nope", body: { requestId: REQUEST_ID, action: { type: "free_text", text: "走る" } } }),
    );
    expect((missing.error as ApiClientError).code).toBe("NOT_FOUND");
  });

  it("中断されたら新しいターンを保存しない", async () => {
    const { api, world, root } = await startWorld();
    const controller = new AbortController();
    const gen = api.advanceWorldNode(
      { worldId: world.id, nodeId: root.id, body: { requestId: REQUEST_ID, action: { type: "free_text", text: "走る" } } },
      controller.signal,
    );
    await gen.next();
    controller.abort();
    const rest = await collect(gen);
    expect((rest.error as DOMException).name).toBe("AbortError");
    expect((await api.getWorld(world.id)).nodes).toHaveLength(1);
  });
});

describe("偽のエラー", () => {
  it("STREAM_INTERRUPTED は narrative_delta 2回のあとに投げる", async () => {
    const { api, world, root, fakeError } = await startWorld();
    fakeError("?fake-error=STREAM_INTERRUPTED&fake-error-endpoint=advanceWorldNode");
    const { events, error } = await collect(
      api.advanceWorldNode({ worldId: world.id, nodeId: root.id, body: { requestId: REQUEST_ID, action: { type: "free_text", text: "走る" } } }),
    );
    expect(events.filter((e) => e.type === "narrative_delta")).toHaveLength(2);
    expect(events.at(-1)?.type).toBe("narrative_delta");
    expect((error as ApiClientError).code).toBe("STREAM_INTERRUPTED");
    expect((await api.getWorld(world.id)).nodes).toHaveLength(1);
  });

  it("AI_BUSY は action_resolved のあとの error イベントで終わる", async () => {
    const { api, world, root, fakeError } = await startWorld();
    fakeError("?fake-error=AI_BUSY&fake-error-endpoint=advanceWorldNode");
    const { events, error } = await collect(
      api.advanceWorldNode({ worldId: world.id, nodeId: root.id, body: { requestId: REQUEST_ID, action: { type: "free_text", text: "走る" } } }),
    );
    expect(error).toBeNull();
    expect(events.map((e) => e.type)).toEqual(["simulating", "action_resolved", "error"]);
    const last = events.at(-1);
    if (last?.type !== "error") throw new Error("error が無い");
    expect(last.error.code).toBe("AI_BUSY");
  });

  it("REQUEST_IN_PROGRESS はイベント0件で投げる", async () => {
    const { api, world, root, fakeError } = await startWorld();
    fakeError("?fake-error=REQUEST_IN_PROGRESS&fake-error-endpoint=advanceWorldNode");
    const { events, error } = await collect(
      api.advanceWorldNode({ worldId: world.id, nodeId: root.id, body: { requestId: REQUEST_ID, action: { type: "free_text", text: "走る" } } }),
    );
    expect(events).toEqual([]);
    expect((error as ApiClientError).code).toBe("REQUEST_IN_PROGRESS");
    expect((error as ApiClientError).status).toBe(409);
  });

  it("createWorld の NETWORK_ERROR のあとも、listWorlds にその世界線がある", async () => {
    const { api, fakeError } = setupApi();
    const persona = await api.createPersona(PROFILE);
    fakeError("?fake-error=NETWORK_ERROR&fake-error-endpoint=createWorld");
    await expect(
      api.createWorld({ personaId: persona.id, title: "t", premise: "もしも", rules: [{ description: "r" }] }),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    const { worlds } = await api.listWorlds();
    expect(worlds).toHaveLength(1);
    expect(worlds[0].title).toBe("t");
  });

  it("createWorldSetup の AI_TIMEOUT は作る前に投げ、次の呼び出しは通る", async () => {
    const { api, fakeError } = setupApi();
    const persona = await api.createPersona(PROFILE);
    fakeError("?fake-error=AI_TIMEOUT&fake-error-endpoint=createWorldSetup");
    await expect(api.createWorldSetup({ personaId: persona.id, premise: "もしも" })).rejects.toMatchObject({ code: "AI_TIMEOUT", status: 504 });
    await expect(api.createWorldSetup({ personaId: persona.id, premise: "もしも" })).resolves.toBeTruthy();
  });

  it("DONE_LOST のあと、同じ入力一式で送り直すと done だけが届き、子のターンは増えない", async () => {
    const { api, world, root, fakeError } = await startWorld();
    fakeError("?fake-error=DONE_LOST&fake-error-endpoint=advanceWorldNode");
    const input = { worldId: world.id, nodeId: root.id, body: { requestId: REQUEST_ID, action: { type: "choice" as const, choiceId: root.choices[1].id } } };
    const lost = await collect(api.advanceWorldNode(input));
    expect(lost.events.some((e) => e.type === "done")).toBe(false);
    expect((lost.error as ApiClientError).code).toBe("STREAM_INTERRUPTED");
    expect((await api.getWorld(world.id)).nodes).toHaveLength(2);

    const resent = await collect(api.advanceWorldNode(input));
    expect(resent.events.map((e) => e.type)).toEqual(["done"]);
    expect((await api.getWorld(world.id)).nodes).toHaveLength(2);
  });
});
