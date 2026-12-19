/**
 * B-7：ターンを進める（advanceWorldNode。設計書 11章）。
 * 世界線は B-5 の createWorld で作る。AIは mock に差し替え、必要なところだけ止めたり失敗させたりする。
 */
// テストの道具を最初に読み込む（テスト用のDBが無いとき、@/server/db より先にここで止めるため）
import { actAs, consentHeaders, jsonRequest, newPlayerWithPersona, routeContext, waitUntilBlockedBy } from "@/server/testing/api";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TurnStreamEvent, WorldDetail, WorldListResponse, WorldNode } from "@/contracts/schemas";
import { WorldState } from "@/lib/engine/schema";
import { addDays, skipDays } from "@/lib/engine/time";
import { STALE_LOCK_MS } from "@/server/advance";
import { AiError } from "@/server/ai/errors";
import { MockWorldLineAi } from "@/server/ai/mock";
import { prisma } from "@/server/db";
import { GET as nodeGET } from "./[worldId]/nodes/[nodeId]/route";
import { POST as advancePOST } from "./[worldId]/nodes/[nodeId]/advance/route";
import { GET as worldGET } from "./[worldId]/route";
import { GET as listGET, POST as worldPOST } from "./route";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));
vi.mock("next/headers", async () => {
  const { cookieJar } = await import("@/server/testing/cookie-jar");
  return { cookies: async () => cookieJar };
});
const fake = vi.hoisted(() => ({ ai: null as unknown }));
vi.mock("@/server/ai/provider", () => ({ getWorldLineAi: () => fake.ai }));

let ai: MockWorldLineAi;
beforeEach(() => {
  ai = new MockWorldLineAi(0);
  fake.ai = ai;
  // 既定は抽選の値を 0.99 にする（世界の出来事が起きない）。出来事を起こすテストだけ値を変える
  vi.spyOn(Math, "random").mockReturnValue(0.99);
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await prisma.$disconnect();
});

type Event = ReturnType<typeof TurnStreamEvent.parse>;

/** 今のプレイヤーで人物像と世界線を作る（createWorld を本当に呼ぶ） */
async function newWorld() {
  const { persona, playerId } = await newPlayerWithPersona();
  const res = await worldPOST(
    jsonRequest("POST", "/api/worlds", { personaId: persona.id, title: "10秒の猶予", premise: "明日から10秒間だけ時間を止められるようになる", rules: [{ description: "1日3回まで" }] }),
  );
  if (res.status !== 201) throw new Error(`世界線を作れませんでした（${res.status}）`);
  const world = WorldDetail.parse(await res.json());
  const root = WorldNode.parse(await (await nodeGET(new Request("http://localhost"), routeContext({ worldId: world.id, nodeId: world.rootNodeId }))).json());
  return { playerId, persona, world, root };
}

function advanceRequest(worldId: string, nodeId: string, body: unknown, init: { contentType?: string; signal?: AbortSignal } = {}) {
  return new Request(`http://localhost/api/worlds/${worldId}/nodes/${nodeId}/advance`, {
    method: "POST",
    headers: { ...consentHeaders(), "Content-Type": init.contentType ?? "application/json" },
    body: JSON.stringify(body),
    signal: init.signal,
  });
}

async function readSse(res: Response): Promise<Event[]> {
  const text = await res.text();
  return text
    .split("\n\n")
    .filter(Boolean)
    .map((block) => TurnStreamEvent.parse(JSON.parse(block.replace(/^data: /, ""))));
}

/** 進めて、ストリームを最後まで読む。ストリームでなければ JSON を返す */
async function advance(worldId: string, nodeId: string, body: unknown, init: { contentType?: string; signal?: AbortSignal } = {}) {
  const res = await advancePOST(advanceRequest(worldId, nodeId, body, init), routeContext({ worldId, nodeId }));
  const isStream = res.headers.get("Content-Type")?.startsWith("text/event-stream") ?? false;
  return isStream
    ? { res, events: await readSse(res), json: null }
    : { res, events: null, json: (await res.json()) as { error: { code: string; message: string } } };
}

function doneNode(events: Event[] | null) {
  const done = events?.at(-1);
  if (done?.type !== "done") throw new Error(`done で終わっていません：${JSON.stringify(events?.at(-1))}`);
  return done.node;
}

/** resolve されるまで待つ Promise（AIの処理を途中で止めるため） */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

const nodesOf = (worldId: string) => prisma.worldNode.findMany({ where: { worldId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
const locksOf = (worldId: string) => prisma.turnRequestLock.findMany({ where: { worldId } });

describe("advanceWorldNode：進める", () => {
  it("選択肢で進める：simulating → action_resolved → narrative_delta → done の順に流し、保存してから done で新しいターンを返す", async () => {
    const { world, root } = await newWorld();
    const requestId = randomUUID();
    const { res, events } = await advance(world.id, root.id, { requestId, action: { type: "choice", choiceId: root.choices[0].id } });
    expect(res.status).toBe(200);
    const types = events!.map((e) => e.type);
    expect(types[0]).toBe("simulating");
    expect(types[1]).toBe("action_resolved");
    expect(types).not.toContain("event_selected");
    expect(types.slice(2, -1).every((t) => t === "narrative_delta")).toBe(true);
    expect(types.at(-1)).toBe("done");

    const node = doneNode(events);
    expect(node).toMatchObject({ worldId: world.id, parentId: root.id, turn: 1, choiceTaken: { type: "choice", choiceId: root.choices[0].id, label: root.choices[0].label } });
    // 描写は流した断片をつないだもの
    expect(node.narrative).toBe(events!.flatMap((e) => (e.type === "narrative_delta" ? [e.text] : [])).join(""));
    // done のターンは、あとで getWorldNode で読んだものと同じ（保存してから送っている）
    const read = await nodeGET(new Request("http://localhost"), routeContext({ worldId: world.id, nodeId: node.id }));
    expect(await read.json()).toEqual(node);

    // 再送の判定に使う値も保存し、世界線の更新日時を進め、処理中の目印は消す
    const saved = await prisma.worldNode.findUniqueOrThrow({ where: { id: node.id } });
    expect(saved).toMatchObject({ requestId, requestAction: { type: "choice", choiceId: root.choices[0].id }, requestTimeSkip: "DAY" });
    expect((await prisma.world.findUniqueOrThrow({ where: { id: world.id } })).updatedAt).toEqual(saved.createdAt);
    expect(await locksOf(world.id)).toEqual([]);

    // 一覧の「続きから」と分岐の木にも出る
    const summary = WorldListResponse.parse(await (await listGET(new Request("http://localhost/api/worlds"))).json()).worlds[0];
    expect(summary).toMatchObject({ id: world.id, nodeCount: 2, latestNodeId: node.id });
    const detail = WorldDetail.parse(await (await worldGET(new Request("http://localhost"), routeContext({ worldId: world.id }))).json());
    expect(detail.nodes.map((n) => [n.turn, n.parentId])).toEqual([
      [0, null],
      [1, root.id],
    ]);
  });

  it("処理中の目印は、保存と同じトランザクションの中で消す（あとで消すのに失敗しても残らない）", async () => {
    const { world, root } = await newWorld();
    // 保存のあとの念のための削除（トランザクションの外）を失敗させる
    vi.spyOn(prisma.turnRequestLock, "deleteMany").mockRejectedValue(new Error("消せない"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { events } = await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } });
    expect(doneNode(events).parentId).toBe(root.id);
    vi.mocked(prisma.turnRequestLock.deleteMany).mockRestore();
    expect(await locksOf(world.id)).toEqual([]);
    errors.mockRestore();
  });

  it("自由入力で進める：AIが読み替え、取った行動は書いた文のまま", async () => {
    const { world, root } = await newWorld();
    const spy = vi.spyOn(ai, "interpretAction");
    const { events } = await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "free_text", text: "  母に電話する  " }, timeSkip: "week" });
    const node = doneNode(events);
    expect(node.choiceTaken).toEqual({ type: "free_text", text: "母に電話する" });
    expect(spy.mock.calls[0][0].text).toBe("母に電話する");
    expect(spy.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
    const saved = await prisma.worldNode.findUniqueOrThrow({ where: { id: node.id } });
    expect(saved).toMatchObject({ requestAction: { type: "free_text", text: "母に電話する" }, requestTimeSkip: "WEEK" });
    // 選んだ期間だけ、ゲームの時間が進む（世界の出来事が起きないとき）
    expect(node.state.currentDate).toBe(addDays(root.state.currentDate, skipDays("week")));
  });

  it("期間を省略すると1日進む", async () => {
    const { world, root } = await newWorld();
    const node = doneNode((await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } })).events);
    expect(node.state.currentDate).toBe(addDays(root.state.currentDate, skipDays("day")));
  });

  it("世界の出来事が起きたら、action_resolved のあと、描写の前に event_selected を流す", async () => {
    const { world, root } = await newWorld();
    vi.spyOn(Math, "random").mockReturnValue(0);
    const { events } = await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } });
    const types = events!.map((e) => e.type);
    const at = types.indexOf("event_selected");
    expect(at).toBeGreaterThan(types.indexOf("action_resolved"));
    expect(at).toBeLessThan(types.indexOf("narrative_delta"));
    const selected = events![at];
    if (selected.type !== "event_selected") throw new Error("event_selected がありません");
    expect(doneNode(events).state.eventHistory.map((e) => e.id)).toContain(selected.event.id);
  });

  it("進めたターンからさらに進められる（ターン番号が増え、前のターンの選択肢から選べる）", async () => {
    const { world, root } = await newWorld();
    const first = doneNode((await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } })).events);
    const second = doneNode((await advance(world.id, first.id, { requestId: randomUUID(), action: { type: "choice", choiceId: first.choices[1].id } })).events);
    expect(second).toMatchObject({ parentId: first.id, turn: 2 });
  });

  it("同じターンから requestId を変えて進めると、別の子ターン（分岐）になる", async () => {
    const { world, root } = await newWorld();
    const a = doneNode((await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } })).events);
    const b = doneNode((await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } })).events);
    expect(a.id).not.toBe(b.id);
    expect([a.parentId, b.parentId]).toEqual([root.id, root.id]);
    expect(await nodesOf(world.id)).toHaveLength(3);
  });

  it("AIには、今の人物像・進める元のターンの状態・保存してある選択肢（intent つき）・切断の合図を渡す", async () => {
    const { world, root, persona } = await newWorld();
    // 世界線を作ったあとに人物像を変えても、進めるときは今の人物像を使う
    await prisma.personaFact.create({ data: { personaId: persona.id, category: "value", content: "あとから足した項目", source: "USER", status: "CONFIRMED" } });
    const spy = vi.spyOn(ai, "narrateTurn");
    await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } });
    const input = spy.mock.calls[0][0];
    expect(input.persona.id).toBe(persona.id);
    expect(input.persona.facts.map((f) => f.content)).toContain("あとから足した項目");
    const stored = await prisma.worldNode.findUniqueOrThrow({ where: { id: root.id } });
    expect(input.before).toEqual(WorldState.parse(stored.state));
    // 選んだ選択肢の行動の形（intent）は、保存してあるものを使う（画面は choiceId しか送らない）
    const storedChoices = stored.choices as { id: string; intent: unknown }[];
    expect(input.action.intent).toEqual(storedChoices.find((c) => c.id === root.choices[0].id)?.intent);
    expect(input.signal).toBeInstanceOf(AbortSignal);
  });

  it("描写には、進める元のターンの本文を渡す（場所と状況をその続きから始めるため）", async () => {
    const { world, root } = await newWorld();
    const spy = vi.spyOn(ai, "narrateTurn");
    const first = doneNode((await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } })).events);
    await advance(world.id, first.id, { requestId: randomUUID(), action: { type: "choice", choiceId: first.choices[0].id } });
    const narratives = await Promise.all([root.id, first.id].map(async (id) => (await prisma.worldNode.findUniqueOrThrow({ where: { id } })).narrative));
    expect(narratives[0]).not.toBe("");
    expect(spy.mock.calls.map((c) => c[0].previousNarrative)).toEqual(narratives);
  });
});

describe("advanceWorldNode：再送と分岐（設計書 11章）", () => {
  it("保存済みの requestId で同じ内容を送り直すと、新しく作らずに既存のターンを done だけで返す（timeSkip の省略は day と同じ）", async () => {
    const { world, root } = await newWorld();
    const requestId = randomUUID();
    const action = { type: "choice", choiceId: root.choices[0].id };
    const first = doneNode((await advance(world.id, root.id, { requestId, action })).events);
    const narrate = vi.spyOn(ai, "narrateTurn");

    // 再送では処理中の目印に触れない（再送どうしが重なっても 409 にならない）
    const lock = vi.spyOn(prisma.turnRequestLock, "createMany");
    const again = await advance(world.id, root.id, { requestId, action, timeSkip: "day" });
    expect(lock).not.toHaveBeenCalled();
    expect(again.res.status).toBe(200);
    expect(again.events!.map((e) => e.type)).toEqual(["done"]);
    expect(doneNode(again.events)).toEqual(first);
    expect(narrate).not.toHaveBeenCalled();
    expect(await nodesOf(world.id)).toHaveLength(2);
  });

  it("保存済みの requestId で内容（action・timeSkip）が違えば、ストリームを始めずに 409 CONFLICT", async () => {
    const { world, root } = await newWorld();
    const requestId = randomUUID();
    await advance(world.id, root.id, { requestId, action: { type: "choice", choiceId: root.choices[0].id } });
    for (const body of [
      { requestId, action: { type: "choice", choiceId: root.choices[1].id } },
      { requestId, action: { type: "choice", choiceId: root.choices[0].id }, timeSkip: "week" },
      { requestId, action: { type: "free_text", text: "別の行動" } },
    ]) {
      const { res, json } = await advance(world.id, root.id, body);
      expect(res.status).toBe(409);
      expect(json?.error.code).toBe("CONFLICT");
    }
    expect(await nodesOf(world.id)).toHaveLength(2);
  });

  it("自由入力でも、同じ requestId で文が違えば 409 CONFLICT", async () => {
    const { world, root } = await newWorld();
    const requestId = randomUUID();
    await advance(world.id, root.id, { requestId, action: { type: "free_text", text: "母に電話する" } });
    const { res, json } = await advance(world.id, root.id, { requestId, action: { type: "free_text", text: "友人に電話する" } });
    expect(res.status).toBe(409);
    expect(json?.error.code).toBe("CONFLICT");
  });

  it("照合のキーには進める元のターンも含む：同じ requestId でも、別のターンから進めれば別の子ターン", async () => {
    const { world, root } = await newWorld();
    const requestId = randomUUID();
    const first = doneNode((await advance(world.id, root.id, { requestId, action: { type: "choice", choiceId: root.choices[0].id } })).events);
    const { events } = await advance(world.id, first.id, { requestId, action: { type: "choice", choiceId: first.choices[0].id } });
    expect(events!.map((e) => e.type)).toContain("action_resolved");
    expect(doneNode(events)).toMatchObject({ parentId: first.id, turn: 2 });
  });

  it("同じ requestId が処理中なら 409 REQUEST_IN_PROGRESS。終わってから送り直すと done だけ", async () => {
    const { world, root } = await newWorld();
    const requestId = randomUUID();
    const body = { requestId, action: { type: "choice", choiceId: root.choices[0].id } };
    const wait = gate();
    const original = ai.proposeChoices.bind(ai);
    const entered = gate();
    vi.spyOn(ai, "proposeChoices").mockImplementation(async (input) => {
      entered.open();
      await wait.opened;
      return original(input);
    });

    const running = advance(world.id, root.id, body);
    await entered.opened;
    const busy = await advance(world.id, root.id, body);
    expect(busy.res.status).toBe(409);
    expect(busy.json?.error.code).toBe("REQUEST_IN_PROGRESS");

    wait.open();
    const node = doneNode((await running).events);
    const again = await advance(world.id, root.id, body);
    expect(again.events!.map((e) => e.type)).toEqual(["done"]);
    expect(doneNode(again.events).id).toBe(node.id);
  });

  it("同じ requestId が同時に届いても、生成と保存は1回だけ（もう一方は REQUEST_IN_PROGRESS）", async () => {
    const { world, root } = await newWorld();
    const body = { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } };
    const narrate = vi.spyOn(ai, "narrateTurn");
    const results = await Promise.all([advance(world.id, root.id, body), advance(world.id, root.id, body)]);
    const statuses = results.map((r) => r.res.status).sort();
    // 先に終わった方が保存していれば、後の方は「保存済み」で done だけになることもある
    const done = results.filter((r) => r.events?.at(-1)?.type === "done");
    const busy = results.filter((r) => r.json?.error.code === "REQUEST_IN_PROGRESS");
    expect(done.length + busy.length).toBe(2);
    expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);
    expect(narrate).toHaveBeenCalledTimes(1);
    expect(await nodesOf(world.id)).toHaveLength(2);
    expect(await locksOf(world.id)).toEqual([]);
  });

  it("AIのエラーは error イベントで返し、何も保存しない。同じ requestId で再試行すると新しく処理する", async () => {
    const { world, root } = await newWorld();
    const body = { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } };
    vi.spyOn(ai, "proposeChoices").mockRejectedValueOnce(new AiError("AI_BUSY", "混み合っています"));
    const failed = await advance(world.id, root.id, body);
    expect(failed.res.status).toBe(200);
    expect(failed.events!.at(-1)).toEqual({ type: "error", error: { code: "AI_BUSY", message: "混み合っています" } });
    expect(await nodesOf(world.id)).toHaveLength(1);
    expect(await locksOf(world.id)).toEqual([]);

    const retried = await advance(world.id, root.id, body);
    expect(retried.events!.map((e) => e.type)).toContain("action_resolved");
    expect(doneNode(retried.events).parentId).toBe(root.id);
  });

  it("切断されたら（AIが止まる）何も保存せず、処理中の目印も消す。同じ requestId で再試行できる", async () => {
    const { world, root } = await newWorld();
    const body = { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } };
    const controller = new AbortController();
    const original = ai.proposeChoices.bind(ai);
    vi.spyOn(ai, "proposeChoices").mockImplementationOnce(async (input) => {
      controller.abort();
      return original(input);
    });
    const cut = await advance(world.id, root.id, body, { signal: controller.signal });
    expect(cut.events!.at(-1)?.type).toBe("error");
    expect(await nodesOf(world.id)).toHaveLength(1);
    expect(await locksOf(world.id)).toEqual([]);

    const retried = await advance(world.id, root.id, body);
    expect(doneNode(retried.events).parentId).toBe(root.id);
  });

  it("保存済みかの確認のあと、目印を取るまでの間に別の処理が保存を終えていたら、作り直さずにそのターンを done だけで返す", async () => {
    const { world, root } = await newWorld();
    const body = { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } };
    const stored = await prisma.worldNode.findUniqueOrThrow({ where: { id: root.id } });
    let other: { id: string } | undefined;
    const createMany = prisma.turnRequestLock.createMany.bind(prisma.turnRequestLock);
    // Prisma の戻り値（PrismaPromise）の型に合わせるため、ふつうの Promise を返す関数を同じ型として渡す
    const raced = async (args: Parameters<typeof createMany>[0]) => {
      // ちょうどこの間に、同じリクエストの別の処理が保存を終えた
      other = await prisma.worldNode.create({
        data: { worldId: world.id, parentId: root.id, turn: 1, state: stored.state as object, narrative: "別の処理", choices: stored.choices as object, requestId: body.requestId, requestAction: body.action, requestTimeSkip: "DAY" },
      });
      return createMany(args);
    };
    vi.spyOn(prisma.turnRequestLock, "createMany").mockImplementationOnce(raced as unknown as typeof createMany);
    const narrate = vi.spyOn(ai, "narrateTurn");
    const { events } = await advance(world.id, root.id, body);
    expect(events!.map((e) => e.type)).toEqual(["done"]);
    expect(doneNode(events).id).toBe(other?.id);
    expect(narrate).not.toHaveBeenCalled();
    expect(await locksOf(world.id)).toEqual([]);
  });

  it("目印を取るまでの間に、同じ requestId で内容の違うターンが保存されていたら 409 CONFLICT（目印は消す）", async () => {
    const { world, root } = await newWorld();
    const body = { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } };
    const stored = await prisma.worldNode.findUniqueOrThrow({ where: { id: root.id } });
    const createMany = prisma.turnRequestLock.createMany.bind(prisma.turnRequestLock);
    const raced = async (args: Parameters<typeof createMany>[0]) => {
      await prisma.worldNode.create({
        data: { worldId: world.id, parentId: root.id, turn: 1, state: stored.state as object, narrative: "別の処理", choices: stored.choices as object, requestId: body.requestId, requestAction: { type: "choice", choiceId: root.choices[1].id }, requestTimeSkip: "DAY" },
      });
      return createMany(args);
    };
    vi.spyOn(prisma.turnRequestLock, "createMany").mockImplementationOnce(raced as unknown as typeof createMany);
    const { res, json } = await advance(world.id, root.id, body);
    expect(res.status).toBe(409);
    expect(json?.error.code).toBe("CONFLICT");
    expect(await locksOf(world.id)).toEqual([]);
  });

  it("生成の途中で同じ組のターンが保存された（まれな競合）ら、保存に失敗せずにそのターンを done で返す", async () => {
    const { world, root } = await newWorld();
    const body = { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } };
    const stored = await prisma.worldNode.findUniqueOrThrow({ where: { id: root.id } });
    let other: { id: string } | undefined;
    const original = ai.proposeChoices.bind(ai);
    vi.spyOn(ai, "proposeChoices").mockImplementationOnce(async (input) => {
      other = await prisma.worldNode.create({
        data: { worldId: world.id, parentId: root.id, turn: 1, state: stored.state as object, narrative: "別の処理", choices: stored.choices as object, requestId: body.requestId, requestAction: body.action, requestTimeSkip: "DAY" },
      });
      return original(input);
    });
    const { events } = await advance(world.id, root.id, body);
    expect(doneNode(events).id).toBe(other?.id);
    expect(await nodesOf(world.id)).toHaveLength(2);
    expect(await locksOf(world.id)).toEqual([]);
  });

  it("異常終了で残った古い処理中の目印は消して処理する。新しい目印が残っていれば処理中とみなす", async () => {
    const { world, root } = await newWorld();
    const body = { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } };
    await prisma.turnRequestLock.create({ data: { worldId: world.id, parentId: root.id, requestId: body.requestId, createdAt: new Date(Date.now() - STALE_LOCK_MS - 60_000) } });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(doneNode((await advance(world.id, root.id, body)).events).parentId).toBe(root.id);
    expect(errors).toHaveBeenCalled();

    const fresh = { requestId: randomUUID(), action: body.action };
    await prisma.turnRequestLock.create({ data: { worldId: world.id, parentId: root.id, requestId: fresh.requestId, createdAt: new Date(Date.now() - STALE_LOCK_MS + 60_000) } });
    const busy = await advance(world.id, root.id, fresh);
    expect(busy.json?.error.code).toBe("REQUEST_IN_PROGRESS");
  });
});

describe("advanceWorldNode：生成を待つ間に人物像の項目が否定されたとき（createWorld と同じ）", () => {
  /** AIが最後の選択肢を作る直前に action を実行する（生成を待つ間の操作） */
  function duringGeneration(action: () => Promise<unknown>) {
    const original = ai.proposeChoices.bind(ai);
    vi.spyOn(ai, "proposeChoices").mockImplementationOnce(async (input) => {
      await action();
      return original(input);
    });
  }

  it("AIに渡した項目が否定されたら、生成結果を捨てて何も保存せず AI_INVALID_OUTPUT。同じ requestId で作り直せば、その項目を使わない", async () => {
    const { world, root, persona } = await newWorld();
    const fact = await prisma.personaFact.create({ data: { personaId: persona.id, category: "daily", content: "夜型の生活", source: "USER", status: "CONFIRMED" } });
    const body = { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } };
    duringGeneration(() => prisma.personaFact.update({ where: { id: fact.id }, data: { status: "REJECTED" } }));

    const failed = await advance(world.id, root.id, body);
    expect(failed.res.status).toBe(200);
    const last = failed.events!.at(-1);
    expect(last?.type).toBe("error");
    if (last?.type !== "error") throw new Error("error で終わっていません");
    expect(last.error.code).toBe("AI_INVALID_OUTPUT");
    expect(await nodesOf(world.id)).toHaveLength(1);
    expect(await locksOf(world.id)).toEqual([]);

    const narrate = vi.spyOn(ai, "narrateTurn");
    const retried = await advance(world.id, root.id, body);
    expect(doneNode(retried.events).parentId).toBe(root.id);
    expect(narrate.mock.calls[0][0].persona.facts.find((f) => f.id === fact.id)?.status).toBe("rejected");
  });

  it("AIに渡していない項目（待つ間に足されたもの・送る前から否定していたもの）の否定では、作り直させない", async () => {
    const { world, root, persona } = await newWorld();
    await prisma.personaFact.create({ data: { personaId: persona.id, category: "daily", content: "前から否定", source: "AI_INFERENCE", status: "REJECTED" } });
    duringGeneration(() =>
      prisma.personaFact.create({ data: { personaId: persona.id, category: "daily", content: "待つ間の推測", source: "AI_INFERENCE", status: "REJECTED" } }),
    );
    const { events } = await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } });
    expect(doneNode(events).parentId).toBe(root.id);
  });

  it("保存が人物像のロックを待つ間に否定が確定しても、ロックのあとで読み直して気づく（何も保存しない）", async () => {
    const { world, root, persona } = await newWorld();
    const fact = await prisma.personaFact.create({ data: { personaId: persona.id, category: "daily", content: "夜型の生活", source: "USER", status: "CONFIRMED" } });
    const entered = gate();
    const release = gate();
    const original = ai.proposeChoices.bind(ai);
    vi.spyOn(ai, "proposeChoices").mockImplementationOnce(async (input) => {
      entered.open();
      await release.opened;
      return original(input);
    });
    const running = advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } });
    await entered.opened;
    await prisma.$transaction(async (tx) => {
      // 項目の否定（updatePersonaFact）と同じく、人物像の行を先に更新してから項目を変える
      await tx.persona.update({ where: { id: persona.id }, data: { updatedAt: new Date() } });
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      release.open();
      await waitUntilBlockedBy(pid);
      await tx.personaFact.update({ where: { id: fact.id }, data: { status: "REJECTED" } });
    });
    const { events } = await running;
    const last = events!.at(-1);
    expect(last?.type === "error" && last.error.code).toBe("AI_INVALID_OUTPUT");
    expect(await nodesOf(world.id)).toHaveLength(1);
    expect(await locksOf(world.id)).toEqual([]);
  });


  it("保存が人物像のロックを待つ間に修正されても（同じIDで内容が変わる）、ロックのあとで読み直して気づく（何も保存しない）", async () => {
    const { world, root, persona } = await newWorld();
    const fact = await prisma.personaFact.create({ data: { personaId: persona.id, category: "daily", content: "夜型の生活", source: "AI_INFERENCE", status: "UNCONFIRMED" } });
    const entered = gate();
    const release = gate();
    const original = ai.proposeChoices.bind(ai);
    vi.spyOn(ai, "proposeChoices").mockImplementationOnce(async (input) => {
      entered.open();
      await release.opened;
      return original(input);
    });
    const running = advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } });
    await entered.opened;
    await prisma.$transaction(async (tx) => {
      // 項目の修正（updatePersonaFact の edit）と同じく、人物像の行を先に更新してから項目を変える
      await tx.persona.update({ where: { id: persona.id }, data: { updatedAt: new Date() } });
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      release.open();
      await waitUntilBlockedBy(pid);
      await tx.personaFact.update({ where: { id: fact.id }, data: { content: "朝型の生活", source: "USER", status: "CONFIRMED" } });
    });
    const { events } = await running;
    const last = events!.at(-1);
    expect(last?.type === "error" && last.error.code).toBe("AI_INVALID_OUTPUT");
    expect(await nodesOf(world.id)).toHaveLength(1);
    expect(await locksOf(world.id)).toEqual([]);
  });

  it("保存が人物像のロックを待つ間に切断されたら、ロックのあとで気づいて何も保存しない（目印も消す）", async () => {
    const { world, root, persona } = await newWorld();
    const controller = new AbortController();
    const entered = gate();
    const release = gate();
    const original = ai.proposeChoices.bind(ai);
    vi.spyOn(ai, "proposeChoices").mockImplementationOnce(async (input) => {
      entered.open();
      await release.opened;
      return original(input);
    });
    const running = advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } }, { signal: controller.signal });
    await entered.opened;
    await prisma.$transaction(async (tx) => {
      await tx.persona.update({ where: { id: persona.id }, data: { updatedAt: new Date() } });
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      release.open();
      await waitUntilBlockedBy(pid);
      // 保存がロックを待っている間に、画面を離れた
      controller.abort();
    });
    const { events } = await running;
    expect(events!.at(-1)?.type).toBe("error");
    expect(await nodesOf(world.id)).toHaveLength(1);
    expect(await locksOf(world.id)).toEqual([]);
  });

  it("世界線の更新日時の書き込みが別の保存を待つ間に切断されても、コミットせずに何も保存しない（目印も消す）", async () => {
    const { world, root } = await newWorld();
    const controller = new AbortController();
    const entered = gate();
    const release = gate();
    const original = ai.proposeChoices.bind(ai);
    vi.spyOn(ai, "proposeChoices").mockImplementationOnce(async (input) => {
      entered.open();
      await release.opened;
      return original(input);
    });
    const running = advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } }, { signal: controller.signal });
    await entered.opened;
    await prisma.$transaction(async (tx) => {
      // 同じ世界線の別のターンの保存（世界線の行を更新している）
      await tx.world.update({ where: { id: world.id }, data: { updatedAt: new Date() } });
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      release.open();
      await waitUntilBlockedBy(pid);
      controller.abort();
    });
    const { events } = await running;
    expect(events!.at(-1)?.type).toBe("error");
    expect(await nodesOf(world.id)).toHaveLength(1);
    expect(await locksOf(world.id)).toEqual([]);
  });
});

describe("advanceWorldNode：ストリームを始める前に確かめること", () => {
  it("同意した送り先が今の送り先と違えば、ストリームを始めずに 428 CONSENT_REQUIRED（AIを呼ばず、処理中の目印も作らない）", async () => {
    const { world, root } = await newWorld();
    const narrate = vi.spyOn(ai, "narrateTurn");
    const req = advanceRequest(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } });
    req.headers.delete("x-worldline-consent");
    const res = await advancePOST(req, routeContext({ worldId: world.id, nodeId: root.id }));
    expect(res.status).toBe(428);
    expect((await res.json()).error.code).toBe("CONSENT_REQUIRED");
    expect(narrate).not.toHaveBeenCalled();
    expect(await locksOf(world.id)).toEqual([]);
    expect(await nodesOf(world.id)).toHaveLength(1);
  });

  it("進める元のターンに無い選択肢は、ストリームを始めずに 409 CONFLICT（AIを呼ばない）", async () => {
    const { world, root } = await newWorld();
    const narrate = vi.spyOn(ai, "narrateTurn");
    const { res, json } = await advance(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: "no-such-choice" } });
    expect(res.status).toBe(409);
    expect(json?.error.code).toBe("CONFLICT");
    expect(narrate).not.toHaveBeenCalled();
    expect(await locksOf(world.id)).toEqual([]);
  });

  it("他人の世界線・別の世界線のターン・存在しないターン・Cookie無しは 404（処理中の目印も作らない）", async () => {
    const owner = await newWorld();
    const another = await newWorld();
    actAs(owner.playerId);
    const body = () => ({ requestId: randomUUID(), action: { type: "free_text", text: "走る" } });
    // 他人の世界線では、処理中の目印を作ろうともしない（持ち主の確認が先）
    const lock = vi.spyOn(prisma.turnRequestLock, "createMany");
    expect((await advance(owner.world.id, another.root.id, body())).res.status).toBe(404);
    expect((await advance(owner.world.id, "no-such-node", body())).res.status).toBe(404);
    actAs(another.playerId);
    const other = await advance(owner.world.id, owner.root.id, body());
    expect(other.res.status).toBe(404);
    expect(other.json?.error.code).toBe("NOT_FOUND");
    actAs(null);
    expect((await advance(owner.world.id, owner.root.id, body())).res.status).toBe(404);
    expect(await locksOf(owner.world.id)).toEqual([]);
    expect(await nodesOf(owner.world.id)).toHaveLength(1);
    expect(lock).not.toHaveBeenCalled();
  });

  it("JSON以外の本文・契約に合わない入力は 400（requestId が UUID でない・未知の項目・空の自由入力）", async () => {
    const { world, root } = await newWorld();
    const ok = { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } };
    expect((await advance(world.id, root.id, ok, { contentType: "text/plain" })).res.status).toBe(400);
    for (const body of [
      { ...ok, requestId: "not-a-uuid" },
      { ...ok, extra: 1 },
      { requestId: randomUUID(), action: { type: "free_text", text: "   " } },
      { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id, intent: { kind: "reveal" } } },
    ]) {
      const { res, json } = await advance(world.id, root.id, body);
      expect(res.status).toBe(400);
      expect(json?.error.code).toBe("VALIDATION_ERROR");
    }
    expect(await nodesOf(world.id)).toHaveLength(1);
  });
});

describe("advanceWorldNode：プレイヤーに見せる範囲（設計書 11章）", () => {
  it("ストリームのどのイベントにも、伏線・事実の一覧・登場人物の目的・知っている事実・記憶・選択肢の行動の形を出さない", async () => {
    const { world, root } = await newWorld();
    // 進める元のターンに、目印を入れた内部の材料を持たせる
    const stored = await prisma.worldNode.findUniqueOrThrow({ where: { id: root.id } });
    const state = WorldState.parse(stored.state);
    state.threads = [{ id: "thread-x", description: "秘密の伏線", originEventId: "ev-x", resolved: false }];
    state.facts = [...state.facts, { id: "secret-fact", content: "秘密の事実", knownByProtagonist: false }];
    state.characters = state.characters.map((c) => ({ ...c, goals: ["秘密の目的"], memories: ["秘密の記憶"], knownFactIds: ["secret-fact"] }));
    await prisma.worldNode.update({ where: { id: root.id }, data: { state } });
    vi.spyOn(Math, "random").mockReturnValue(0);

    const res = await advancePOST(
      advanceRequest(world.id, root.id, { requestId: randomUUID(), action: { type: "choice", choiceId: root.choices[0].id } }),
      routeContext({ worldId: world.id, nodeId: root.id }),
    );
    const text = await res.text();
    expect(text).toContain('"type":"done"');
    // 世界の出来事が起きた（出来事が開く伏線の中身も出さないことを確かめるため）
    expect(text).toContain('"type":"event_selected"');
    for (const secret of ["相談の中身はまだわからない", "誘いの本当の理由はまだわからない", "秘密の伏線", "秘密の事実", "秘密の目的", "秘密の記憶", "secret-fact", '"intent"', '"threads"', '"facts"', '"goals"', '"memories"', '"knownFactIds"', '"requestId"']) {
      expect(text).not.toContain(secret);
    }
    // 内部の状態にはそのまま残している（次のターンの材料になる）
    const saved = await prisma.worldNode.findFirstOrThrow({ where: { worldId: world.id, parentId: root.id } });
    expect(JSON.stringify(saved.state)).toContain("秘密の目的");
    expect(JSON.stringify(saved.choices)).toContain('"intent"');
  });
});
