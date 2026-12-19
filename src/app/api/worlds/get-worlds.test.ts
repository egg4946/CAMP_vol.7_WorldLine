/**
 * B-6：世界線の参照（listWorlds / getWorld / getWorldNode）。
 * 世界線は B-5 の createWorld で作り（AIは mock に差し替える）、分岐や内部の材料を含むターンはDBに直接足す。
 */
// テストの道具を最初に読み込む（テスト用のDBが無いとき、@/server/db より先にここで止めるため）
import { actAs, actWithRawCookie, jsonRequest, newPlayerWithPersona, routeContext } from "@/server/testing/api";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { WorldDetail, WorldListResponse, WorldNode } from "@/contracts/schemas";
import { sampleState } from "@/lib/engine/fixtures";
import { WorldState } from "@/lib/engine/schema";
import { MockWorldLineAi } from "@/server/ai/mock";
import { prisma } from "@/server/db";
import { toNodeSummary, toPublicChoices, toPublicState, toWorldNode } from "@/server/world";
import { GET as nodeGET } from "./[worldId]/nodes/[nodeId]/route";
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

beforeEach(() => {
  fake.ai = new MockWorldLineAi(0);
});

afterAll(async () => {
  await prisma.$disconnect();
});

/** 内部の材料に入れる目印。返すものに1つでも出たら漏れている */
const SECRETS = ["秘密の伏線", "秘密の事実", "秘密の目的", "秘密の記憶", "secret-fact-1", "秘密の行動の形"];

/** 今のプレイヤーで世界線を作る（createWorld を本当に呼ぶ） */
async function createWorld(personaId: string, title = "10秒の猶予") {
  const res = await worldPOST(
    jsonRequest("POST", "/api/worlds", { personaId, title, premise: "明日から10秒間だけ時間を止められるようになる", rules: [{ description: "1日3回まで" }] }),
  );
  if (res.status !== 201) throw new Error(`世界線を作れませんでした（${res.status}）`);
  return WorldDetail.parse(await res.json());
}

async function list() {
  const res = await listGET(new Request("http://localhost/api/worlds"));
  return { res, json: await res.json() };
}

async function getWorld(worldId: string) {
  const res = await worldGET(new Request(`http://localhost/api/worlds/${worldId}`), routeContext({ worldId }));
  return { res, json: await res.json() };
}

async function getNode(worldId: string, nodeId: string) {
  const res = await nodeGET(new Request(`http://localhost/api/worlds/${worldId}/nodes/${nodeId}`), routeContext({ worldId, nodeId }));
  return { res, json: await res.json() };
}

/**
 * ターンを1つDBに足す（B-7 ができるまでの代わり）。状態は最初のターンをもとに、ターン番号と出来事を足したもの。
 * secrets を付けると、内部の材料（伏線・事実・目的・知っている事実・記憶・選択肢の行動の形）に目印を入れる
 */
async function addNode(
  worldId: string,
  parentId: string,
  turn: number,
  options: { createdAt?: Date; secrets?: boolean; eventTitle?: string; choiceTaken?: unknown } = {},
) {
  const root = await prisma.worldNode.findFirstOrThrow({ where: { worldId, parentId: null } });
  const base = WorldState.parse(root.state);
  const state: WorldState = {
    ...base,
    turn,
    eventHistory: [
      ...base.eventHistory,
      {
        id: `ev-${turn}-${Math.random().toString(36).slice(2, 8)}`,
        turn,
        at: base.currentDate,
        title: options.eventTitle ?? `出来事${turn}`,
        summary: "描写された場面",
        category: "daily",
        causeEventIds: [],
        outcome: null,
      },
    ],
  };
  if (options.secrets) {
    state.threads = [{ id: "thread-1", description: "秘密の伏線", originEventId: state.eventHistory[0]?.id ?? "ev-0", resolved: false }];
    state.facts = [{ id: "secret-fact-1", content: "秘密の事実", knownByProtagonist: true }];
    state.characters = state.characters.map((c) => ({ ...c, goals: ["秘密の目的"], knownFactIds: ["secret-fact-1"], memories: ["秘密の記憶"] }));
  }
  const choices = storedChoices(options.secrets === true);
  return prisma.worldNode.create({
    data: {
      worldId,
      parentId,
      turn,
      state: WorldState.parse(state),
      narrative: `ターン${turn}の物語`,
      choices,
      choiceTaken: (options.choiceTaken ?? { type: "choice", choiceId: "c-1", label: "打ち明ける" }) as object,
      ...(options.createdAt ? { createdAt: options.createdAt } : {}),
    },
  });
}

/** 保存する形の選択肢（intent つき） */
function storedChoices(secret: boolean) {
  const intent = (summary: string) => ({
    kind: "talk" as const,
    targetCharacterId: null,
    factId: secret ? "secret-fact-1" : null,
    approach: "normal" as const,
    summary: secret ? "秘密の行動の形" : summary,
  });
  return [
    { id: "c-1", label: "打ち明ける", kind: "persona_aligned" as const, intent: intent("打ち明ける") },
    { id: "c-2", label: "黙っている", kind: "unexpected" as const, intent: intent("黙っている") },
  ];
}

function expectNoSecrets(value: unknown) {
  const text = JSON.stringify(value);
  for (const secret of SECRETS) expect(text).not.toContain(secret);
  for (const key of ["threads", "facts", "goals", "knownFactIds", "memories", "intent", "requestId", "requestAction"]) {
    expect(text).not.toContain(`"${key}"`);
  }
}

describe("listWorlds", () => {
  it("Cookie が無い・不正なら空の一覧（200）", async () => {
    actAs(null);
    expect((await list()).json).toEqual({ worlds: [] });
    actWithRawCookie("not-a-player");
    expect((await list()).json).toEqual({ worlds: [] });
  });

  it("自分の世界線だけを、更新が新しい順に返す（ターン数と最後に作られたターンも）", async () => {
    const other = await newPlayerWithPersona();
    await createWorld(other.persona.id, "他人の世界線");
    const { persona } = await newPlayerWithPersona();
    const older = await createWorld(persona.id, "古い");
    const newer = await createWorld(persona.id, "新しい");
    await prisma.world.update({ where: { id: older.id }, data: { updatedAt: new Date("2026-01-01T00:00:00Z") } });
    await prisma.world.update({ where: { id: newer.id }, data: { updatedAt: new Date("2026-01-02T00:00:00Z") } });

    const { res, json } = await list();
    expect(res.status).toBe(200);
    const body = WorldListResponse.parse(json);
    expect(body.worlds.map((w) => w.title)).toEqual(["新しい", "古い"]);
    expect(body.worlds[0]).toEqual({
      id: newer.id,
      title: "新しい",
      premise: newer.premise,
      nodeCount: 1,
      latestNodeId: newer.rootNodeId,
      createdAt: newer.createdAt,
      updatedAt: "2026-01-02T00:00:00.000Z",
    });
  });

  it("最後に作られたターンは、ターン番号ではなく作った日時で決める（古いターンから分岐したら、その分岐）", async () => {
    const { persona } = await newPlayerWithPersona();
    const world = await createWorld(persona.id);
    const t1 = await addNode(world.id, world.rootNodeId, 1, { createdAt: new Date("2030-01-01T00:00:01Z") });
    await addNode(world.id, t1.id, 2, { createdAt: new Date("2030-01-01T00:00:02Z") });
    const branch = await addNode(world.id, world.rootNodeId, 1, { createdAt: new Date("2030-01-01T00:00:03Z") });

    const [summary] = WorldListResponse.parse((await list()).json).worlds;
    expect(summary.nodeCount).toBe(4);
    expect(summary.latestNodeId).toBe(branch.id);
  });

  it("ターンの状態（JSON）は読まない（状態が壊れていても一覧は出る。重い状態を全部読まないため）", async () => {
    const { persona } = await newPlayerWithPersona();
    const world = await createWorld(persona.id);
    await prisma.worldNode.create({ data: { worldId: world.id, parentId: world.rootNodeId, turn: 1, state: { broken: true } } });
    const { res, json } = await list();
    expect(res.status).toBe(200);
    expect(WorldListResponse.parse(json).worlds[0].nodeCount).toBe(2);
  });
});

describe("listWorlds（壊れたデータ）", () => {
  it("ターンの無い世界線は、一覧全体を失敗させずにその世界線だけ出さない", async () => {
    const { persona, playerId } = await newPlayerWithPersona();
    const ok = await createWorld(persona.id, "ふつう");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const empty = await prisma.world.create({ data: { playerId, personaId: persona.id, title: "ターン無し", premise: "p" } });
    const { res, json } = await list();
    expect(res.status).toBe(200);
    expect(WorldListResponse.parse(json).worlds.map((w) => w.id)).toEqual([ok.id]);
    expect(spy.mock.calls.flat().join(" ")).toContain(empty.id);
    spy.mockRestore();
  });
});

describe("getWorld", () => {
  it("世界線の詳細と、すべてのターンの要約をターンの昇順で返す", async () => {
    const { persona } = await newPlayerWithPersona();
    const world = await createWorld(persona.id);
    const t1 = await addNode(world.id, world.rootNodeId, 1, { eventTitle: "能力に気づく" });
    await addNode(world.id, t1.id, 2, { eventTitle: "友人に話す", choiceTaken: { type: "free_text", text: "走って逃げる" } });

    const { res, json } = await getWorld(world.id);
    expect(res.status).toBe(200);
    const detail = WorldDetail.parse(json);
    expect(detail).toMatchObject({ id: world.id, personaId: persona.id, title: world.title, premise: world.premise, rootNodeId: world.rootNodeId });
    expect(detail.nodes.map((n) => [n.turn, n.parentId, n.eventTitle])).toEqual([
      [0, null, null],
      [1, world.rootNodeId, "能力に気づく"],
      [2, t1.id, "友人に話す"],
    ]);
    expect(detail.nodes[1].choiceTaken).toEqual({ type: "choice", choiceId: "c-1", label: "打ち明ける" });
    expect(detail.nodes[2].choiceTaken).toEqual({ type: "free_text", text: "走って逃げる" });
  });

  it("分岐の木は、ターンの日時と出来事だけを使う（ほかの部分が壊れたターンがあっても木は出せる）", async () => {
    const { persona } = await newPlayerWithPersona();
    const world = await createWorld(persona.id);
    const root = WorldState.parse((await prisma.worldNode.findUniqueOrThrow({ where: { id: world.rootNodeId } })).state);
    await prisma.worldNode.create({
      data: {
        worldId: world.id,
        parentId: world.rootNodeId,
        turn: 1,
        state: { turn: 1, currentDate: "2026-12-11T09:00:00+09:00", eventHistory: root.eventHistory, characters: "壊れている" },
      },
    });
    const { res, json } = await getWorld(world.id);
    expect(res.status).toBe(200);
    expect(WorldDetail.parse(json).nodes.map((n) => [n.turn, n.currentDate])).toEqual([
      [0, root.currentDate],
      [1, "2026-12-11T09:00:00+09:00"],
    ]);
  });

  it("他人の世界線・存在しない世界線・Cookie無しは 404", async () => {
    const owner = await newPlayerWithPersona();
    const world = await createWorld(owner.persona.id);
    await newPlayerWithPersona();
    for (const run of [() => getWorld(world.id), () => getWorld("no-such-world")]) {
      const { res, json } = await run();
      expect(res.status).toBe(404);
      expect(json.error.code).toBe("NOT_FOUND");
    }
    actAs(null);
    expect((await getWorld(world.id)).res.status).toBe(404);
    actAs(owner.playerId);
    expect((await getWorld(world.id)).res.status).toBe(200);
  });
});

describe("getWorldNode", () => {
  it("最初のターン：公開用の状態・導入文・選択肢（intent なし）を返す", async () => {
    const { persona } = await newPlayerWithPersona();
    const world = await createWorld(persona.id);
    const { res, json } = await getNode(world.id, world.rootNodeId);
    expect(res.status).toBe(200);
    const node = WorldNode.parse(json);
    const stored = await prisma.worldNode.findUniqueOrThrow({ where: { id: world.rootNodeId } });
    expect(node).toEqual({
      id: world.rootNodeId,
      worldId: world.id,
      parentId: null,
      turn: 0,
      state: toPublicState(WorldState.parse(stored.state)),
      narrative: stored.narrative,
      choices: toPublicChoices(stored.choices),
      choiceTaken: null,
      createdAt: stored.createdAt.toISOString(),
    });
    expect(node.narrative.length).toBeGreaterThan(0);
    expect(node.choices.length).toBeGreaterThanOrEqual(2);
    expectNoSecrets(json);
  });

  it("他人の世界線・別の世界線のターン・存在しないターン・Cookie無しは 404（ターンの存在を教えない）", async () => {
    const owner = await newPlayerWithPersona();
    const world = await createWorld(owner.persona.id);
    const another = await createWorld(owner.persona.id, "別の世界線");

    // 別の世界線のターンを、この世界線のターンとしては返さない
    const cross = await getNode(world.id, another.rootNodeId);
    expect(cross.res.status).toBe(404);
    expect(cross.json.error.code).toBe("NOT_FOUND");
    expect((await getNode(world.id, "no-such-node")).res.status).toBe(404);
    expect((await getNode("no-such-world", world.rootNodeId)).res.status).toBe(404);

    await newPlayerWithPersona();
    expect((await getNode(world.id, world.rootNodeId)).res.status).toBe(404);
    actAs(null);
    expect((await getNode(world.id, world.rootNodeId)).res.status).toBe(404);
  });
});

describe("プレイヤーに見せる範囲（設計書 11章の受け入れ条件）", () => {
  it("伏線・事実の一覧・登場人物の目的・知っている事実・記憶・選択肢の行動の形は、一覧・詳細・ターンのどこにも出ない", async () => {
    const { persona } = await newPlayerWithPersona();
    const world = await createWorld(persona.id);
    const node = await addNode(world.id, world.rootNodeId, 1, {
      secrets: true,
      choiceTaken: { type: "choice", choiceId: "c-1", label: "打ち明ける", intent: { summary: "秘密の行動の形" } },
    });

    const responses = [(await list()).json, (await getWorld(world.id)).json, (await getNode(world.id, node.id)).json];
    for (const json of responses) expectNoSecrets(json);

    // 描写された場面（登場人物・信頼・出来事の履歴）は見せる
    const shown = WorldNode.parse(responses[2]);
    expect(shown.state.characters.length).toBeGreaterThan(0);
    expect(shown.state.eventHistory.map((e) => e.title)).toContain("出来事1");
    expect(shown.choices).toEqual([
      { id: "c-1", label: "打ち明ける", kind: "persona_aligned" },
      { id: "c-2", label: "黙っている", kind: "unexpected" },
    ]);
    // 取った行動は見せる（保存してある intent は外す）
    expect(shown.choiceTaken).toEqual({ type: "choice", choiceId: "c-1", label: "打ち明ける" });
  });

  it("返す形を作る関数自体が内部の材料を含めない（応答の検査で取り除かれることに頼らない。B-7 のストリームでも使うため）", async () => {
    const { persona } = await newPlayerWithPersona();
    const world = await createWorld(persona.id);
    const node = await addNode(world.id, world.rootNodeId, 1, {
      secrets: true,
      choiceTaken: { type: "choice", choiceId: "c-1", label: "打ち明ける", intent: { summary: "秘密の行動の形" } },
    });
    const state = toPublicState(WorldState.parse(node.state));
    expectNoSecrets(state);
    expectNoSecrets(toPublicChoices(node.choices));
    expectNoSecrets(toWorldNode(node));
    expectNoSecrets(toNodeSummary(node));
    // 公開してよい項目はそのまま
    const internal = WorldState.parse(node.state);
    expect(state.protagonist).toEqual(internal.protagonist);
    expect(state.bonds).toEqual(internal.bonds);
    expect(state.rules).toEqual(internal.rules);
    expect(state.pendingDecision).toEqual(internal.pendingDecision);
    expect(state.characters.map((c) => [c.id, c.name, c.trust, c.registeredPersonId])).toEqual(
      internal.characters.map((c) => [c.id, c.name, c.trust, c.registeredPersonId]),
    );
  });

  it("ルール違反の記録は見せ、能力の出番・発動の記録は見せない（設計書 2026-12-19 試遊2回目 4・11）", () => {
    const base = sampleState();
    const state: WorldState = {
      ...base,
      premiseLastSeenTurn: 2,
      abilityLastActivatedAt: "2026-12-05T09:00:00+09:00",
      eventHistory: [...base.eventHistory, { ...base.eventHistory[0], id: "action-t9", ruleViolation: true }],
    };
    const shown = toPublicState(state);
    expect(shown.eventHistory.at(-1)?.ruleViolation).toBe(true);
    expect(shown.eventHistory[0]).not.toHaveProperty("ruleViolation");
    expect(shown).not.toHaveProperty("premiseLastSeenTurn");
    expect(shown).not.toHaveProperty("abilityLastActivatedAt");
  });

  it("見せてよい項目は、値をそのまま返す（空の項目が無い状態で、1つずつ確かめる）", () => {
    const base = sampleState();
    const state: WorldState = {
      ...base,
      abilityLastActivatedAt: base.currentDate,
      characters: [
        {
          ...base.characters[0],
          goals: ["目的"],
          knownFactIds: ["fact-ability"],
          memories: ["記憶"],
          relationship: { description: "気の置けない友人", recentChanges: ["少し距離が縮まった"] },
          registeredPersonId: "person-1",
        },
        base.characters[1],
      ],
      eventHistory: [
        ...base.eventHistory,
        { id: "action-t3", turn: 3, at: "2026-12-04T10:00:00+09:00", title: "打ち明ける", summary: "友人に話した", category: "protagonist", causeEventIds: ["ev-2"], outcome: "partial" },
      ],
      pendingDecision: { eventId: "ev-2", question: "このまま隠す？" },
    };
    // 期待値は toPublicState を使わず、内部の材料と能力の記録を除いて作る
    const omit = (o: object, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
    const clone = structuredClone(state);
    const expected = {
      ...omit(clone, ["facts", "threads", "characters", "premiseLastSeenTurn", "abilityLastActivatedAt"]),
      characters: clone.characters.map((c) => omit(c, ["goals", "knownFactIds", "memories"])),
    };
    expect(toPublicState(state)).toEqual(expected);
    expect(Object.keys(toPublicState(state)).sort()).toEqual(Object.keys(expected).sort());
    // 元の状態を変えても、返した形は変わらない（配列を共有しない）
    const publicState = toPublicState(state);
    state.characters[0].relationship.recentChanges.push("変更");
    state.eventHistory[0].causeEventIds.push("変更");
    state.protagonist.abilities.push("変更");
    expect(publicState).toEqual(expected);
  });

  it("保留中の決断があれば、そのまま見せる", async () => {
    const { persona } = await newPlayerWithPersona();
    const world = await createWorld(persona.id);
    const root = await prisma.worldNode.findUniqueOrThrow({ where: { id: world.rootNodeId } });
    const state = WorldState.parse(root.state);
    const decided = toPublicState({ ...state, pendingDecision: { eventId: "ev-x", question: "打ち明ける？" } });
    expect(decided.pendingDecision).toEqual({ eventId: "ev-x", question: "打ち明ける？" });
  });
});
