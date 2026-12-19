/**
 * B-5：世界線の作成（createWorldSetup / createWorld）。
 * AIは差し替える（.env が groq でも本物のLLMを呼ばない）。DBは本物を使う。
 */
// テストの道具を最初に読み込む（テスト用のDBが無いとき、@/server/db より先にここで止めるため）
import { actAs, consentHeaders, newPlayerWithPersona, TEST_PROFILE, waitUntilBlockedBy } from "@/server/testing/api";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CreateWorldRequest, WorldDetail, WorldSetupProposal } from "@/contracts/schemas";
import { sampleState } from "@/lib/engine/fixtures";
import { WorldState, type Choice } from "@/lib/engine/schema";
import { AiError } from "@/server/ai/errors";
import { MockWorldLineAi } from "@/server/ai/mock";
import { prisma } from "@/server/db";
import { cutText, gameStartDate, planAnswerFacts, toWorldDetail } from "@/server/world";
import { POST as setupPOST } from "../world-setups/route";
import { POST as worldPOST } from "./route";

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
});

afterAll(async () => {
  await prisma.$disconnect();
});

const premise = "明日から10秒間だけ時間を止められるようになる";

/** 画面と同じく JSON（Content-Type: application/json）で送る */
function post(path: string, body: unknown, contentType = "application/json"): Request {
  return new Request(`http://localhost${path}`, { method: "POST", headers: { ...consentHeaders(), "Content-Type": contentType }, body: JSON.stringify(body) });
}

async function proposeSetup(body: unknown, contentType?: string) {
  const res = await setupPOST(post("/api/world-setups", body, contentType));
  return { res, json: await res.json() };
}

async function createWorld(body: unknown, contentType?: string) {
  const res = await worldPOST(post("/api/worlds", body, contentType));
  return { res, json: await res.json() };
}

async function factsOf(personaId: string) {
  return prisma.personaFact.findMany({ where: { personaId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
}

function worldRequest(personaId: string, extra: Record<string, unknown> = {}) {
  return { personaId, title: "10秒の猶予", premise, rules: [{ description: "時間停止は最大10秒、1日3回まで" }], ...extra };
}

describe("createWorldSetup", () => {
  it("ルールと質問の提案を返す（質問にはIDを付ける）。保存はしない", async () => {
    const { persona, playerId } = await newPlayerWithPersona();
    const spy = vi.spyOn(ai, "proposeWorldSetup");
    const { res, json } = await proposeSetup({ personaId: persona.id, premise: `  ${premise}  ` });
    expect(res.status).toBe(200);
    const proposal = WorldSetupProposal.parse(json);
    expect(proposal.premise).toBe(premise);
    expect(proposal.questions.map((q) => q.id)).toEqual(proposal.questions.map((_, i) => `q-${i + 1}`));
    expect(spy.mock.calls[0][0]).toMatchObject({ premise, persona: { id: persona.id } });
    expect(spy.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
    expect(await prisma.world.count({ where: { playerId } })).toBe(0);
  });

  it("AIの提案の前後の空白を取り除き、空になったルール・選択肢・質問は使わない。同じ選択肢は1つにする（画面がボタンを文字で見分けるため）", async () => {
    const { persona } = await newPlayerWithPersona();
    vi.spyOn(ai, "proposeWorldSetup").mockResolvedValue({
      title: "  空白つきの題  ",
      rules: [{ description: "  " }, { description: " 1日3回まで " }],
      questions: [
        { text: " 打ち明ける？ ", options: [" はい ", "  ", "いいえ"], allowFreeText: true },
        { text: "  ", options: ["a", "b"], allowFreeText: false },
        { text: "選択肢が足りない質問", options: ["a", " "], allowFreeText: false },
        { text: "同じ選択肢が重なる質問", options: ["する", " する ", "しない", "しない"], allowFreeText: false },
        { text: "重ねると1つしか残らない質問", options: ["a", " a"], allowFreeText: false },
      ],
    });
    const { res, json } = await proposeSetup({ personaId: persona.id, premise });
    expect(res.status).toBe(200);
    expect(WorldSetupProposal.parse(json)).toEqual({
      title: "空白つきの題",
      premise,
      rules: [{ description: "1日3回まで" }],
      questions: [
        { id: "q-1", text: "打ち明ける？", options: ["はい", "いいえ"], allowFreeText: true },
        { id: "q-2", text: "同じ選択肢が重なる質問", options: ["する", "しない"], allowFreeText: false },
      ],
    });
  });

  it("空白を取り除くと題かルールが空になる提案は、AIの出力の誤り（AI_INVALID_OUTPUT）にする", async () => {
    const { persona } = await newPlayerWithPersona();
    const spy = vi.spyOn(ai, "proposeWorldSetup");
    spy.mockResolvedValueOnce({ title: "   ", rules: [{ description: "ルール" }], questions: [] });
    spy.mockResolvedValueOnce({ title: "題", rules: [{ description: "  " }], questions: [] });
    for (let i = 0; i < 2; i++) {
      const { res, json } = await proposeSetup({ personaId: persona.id, premise });
      expect(res.status).toBe(502);
      expect(json.error.code).toBe("AI_INVALID_OUTPUT");
    }
  });

  it("提案はそのまま createWorld のリクエストに使える", async () => {
    const { persona } = await newPlayerWithPersona();
    const proposal = WorldSetupProposal.parse((await proposeSetup({ personaId: persona.id, premise })).json);
    const request = CreateWorldRequest.parse({
      personaId: persona.id,
      title: proposal.title,
      premise: proposal.premise,
      rules: proposal.rules,
      answers: proposal.questions.map((q) => ({ questionText: q.text, answer: q.options[0] })),
    });
    expect((await createWorld(request)).res.status).toBe(201);
  });

  it("他のプレイヤーの人物像・Cookie無しは 404（AIを呼ばない）", async () => {
    const { persona } = await newPlayerWithPersona();
    const spy = vi.spyOn(ai, "proposeWorldSetup");
    const other = await prisma.player.create({ data: {} });
    for (const as of [other.id, null]) {
      actAs(as);
      const { res, json } = await proposeSetup({ personaId: persona.id, premise });
      expect(res.status).toBe(404);
      expect(json.error.code).toBe("NOT_FOUND");
    }
    expect(spy).not.toHaveBeenCalled();
  });

  it("AIのエラーはコードのまま返す", async () => {
    const { persona } = await newPlayerWithPersona();
    vi.spyOn(ai, "proposeWorldSetup").mockRejectedValue(new AiError("AI_TIMEOUT", "時間切れ"));
    const { res, json } = await proposeSetup({ personaId: persona.id, premise });
    expect(res.status).toBe(504);
    expect(json.error.code).toBe("AI_TIMEOUT");
  });
});

describe("createWorld", () => {
  it("世界線と最初のターン（turn 0）を保存し、201で WorldDetail を返す", async () => {
    const { persona, playerId } = await newPlayerWithPersona();
    const { res, json } = await createWorld(worldRequest(persona.id));
    expect(res.status).toBe(201);
    const detail = WorldDetail.parse(json);
    expect(detail).toMatchObject({ personaId: persona.id, title: "10秒の猶予", premise });
    expect(detail.nodes).toHaveLength(1);
    expect(detail.nodes[0]).toMatchObject({ id: detail.rootNodeId, parentId: null, turn: 0, eventTitle: null, choiceTaken: null });

    const world = await prisma.world.findUniqueOrThrow({ where: { id: detail.id }, include: { nodes: true } });
    expect(world.playerId).toBe(playerId);
    const [root] = world.nodes;
    const state = WorldState.parse(root.state);
    expect(state.turn).toBe(0);
    expect(state.rules).toEqual([{ id: "rule-1", description: "時間停止は最大10秒、1日3回まで" }]);
    expect(state.currentDate).toBe(detail.nodes[0].currentDate);
    expect(root.narrative).toContain(premise);
    // 選択肢は行動の形（intent）つきで保存する（次のターンで choiceId から引くため）
    expect((root.choices as Choice[]).every((c) => typeof c.intent === "object")).toBe(true);
    expect(root.requestId).toBeNull();
  });

  it("身近な人は全員が登場人物になり、数値の初期値はプログラムが決める", async () => {
    const { persona } = await newPlayerWithPersona({ ...TEST_PROFILE, people: [{ nickname: "タク", relation: "friend", note: "お調子者" }] });
    const { json } = await createWorld(worldRequest(persona.id));
    const root = await prisma.worldNode.findUniqueOrThrow({ where: { id: json.rootNodeId } });
    const state = WorldState.parse(root.state);
    const taku = state.characters.find((c) => c.registeredPersonId === persona.people[0].id);
    expect(taku).toMatchObject({ id: `p-${persona.people[0].id}`, name: "タク", trust: 70 });
    expect(state.protagonist.stats).toEqual({ stamina: 50, morale: 50, reputation: 50, mastery: 50 });
  });

  it("AIの人物のIDが身近な人と重なったら付け替え、最初の選択肢の相手も付け替える", async () => {
    const { persona } = await newPlayerWithPersona({ ...TEST_PROFILE, people: [{ nickname: "タク", relation: "friend" }] });
    const clash = `p-${persona.people[0].id}`;
    const base = await new MockWorldLineAi(0).createInitialWorld({ persona: { ...persona, facts: [] }, title: "t", premise, rules: [], startDate: gameStartDate() });
    vi.spyOn(ai, "createInitialWorld").mockResolvedValue({
      ...base,
      characters: [{ ...base.characters[0], id: clash, name: "AIの人物" }],
      choices: [
        { id: "c1", label: "AIの人物と話す", kind: "persona_aligned", intent: { kind: "talk", targetCharacterId: clash, factId: null, approach: "normal", summary: "話す" } },
        base.choices[1],
      ],
    });
    const { res, json } = await createWorld(worldRequest(persona.id));
    expect(res.status).toBe(201);
    const root = await prisma.worldNode.findUniqueOrThrow({ where: { id: json.rootNodeId } });
    const state = WorldState.parse(root.state);
    const aiPerson = state.characters.find((c) => c.name === "AIの人物");
    expect(aiPerson?.id).not.toBe(clash);
    expect(aiPerson?.registeredPersonId).toBeNull();
    expect(state.characters.find((c) => c.id === clash)?.name).toBe("タク");
    expect((root.choices as Choice[])[0].intent.targetCharacterId).toBe(aiPerson?.id);
  });

  it("最初の選択肢の文言の末尾にある、行動の種類のタグを取り除いて保存する", async () => {
    const { persona } = await newPlayerWithPersona();
    const base = await new MockWorldLineAi(0).createInitialWorld({ persona: { ...persona, facts: [] }, title: "t", premise, rules: [], startDate: gameStartDate() });
    vi.spyOn(ai, "createInitialWorld").mockResolvedValue({
      ...base,
      choices: base.choices.map((c) => ({ ...c, label: `${c.label}（${c.intent.kind}）` })),
    });
    const { res, json } = await createWorld(worldRequest(persona.id));
    expect(res.status).toBe(201);
    const root = await prisma.worldNode.findUniqueOrThrow({ where: { id: json.rootNodeId } });
    expect((root.choices as Choice[]).map((c) => c.label)).toEqual(base.choices.map((c) => c.label));
  });

  it("導入文で完全に同じ段落が続いていれば、1つにして保存する", async () => {
    const { persona } = await newPlayerWithPersona();
    const base = await new MockWorldLineAi(0).createInitialWorld({ persona: { ...persona, facts: [] }, title: "t", premise, rules: [], startDate: gameStartDate() });
    vi.spyOn(ai, "createInitialWorld").mockResolvedValue({ ...base, openingNarrative: "朝が来た。\n\n誰の声を聞くか決める。\n\n誰の声を聞くか決める。" });
    const { res, json } = await createWorld(worldRequest(persona.id));
    expect(res.status).toBe(201);
    const root = await prisma.worldNode.findUniqueOrThrow({ where: { id: json.rootNodeId } });
    expect(root.narrative).toBe("朝が来た。\n\n誰の声を聞くか決める。");
  });

  it("回答は人物像の項目（区分 value・「質問：回答」・本人の入力・確認済み）として保存し、AIにも渡す（画面の固定データと同じ）", async () => {
    const { persona } = await newPlayerWithPersona();
    const spy = vi.spyOn(ai, "createInitialWorld");
    const answers = [{ questionText: "この力を周りに打ち明ける？", answer: "誰にも言わない" }];
    expect((await createWorld(worldRequest(persona.id, { answers }))).res.status).toBe(201);

    const facts = await factsOf(persona.id);
    expect(facts.map(({ category, content, source, status }) => ({ category, content, source, status }))).toEqual([
      { category: "value", content: "この力を周りに打ち明ける？：誰にも言わない", source: "USER", status: "CONFIRMED" },
    ]);
    const input = spy.mock.calls[0][0];
    expect(input.persona.facts.map((f) => f.content)).toContain("この力を周りに打ち明ける？：誰にも言わない");
    expect(input.rules).toEqual([{ id: "rule-1", description: "時間停止は最大10秒、1日3回まで" }]);
    expect(input.signal).toBeInstanceOf(AbortSignal);
  });

  it("回答の項目は、質問80文字・回答100文字までにして、項目の修正（edit）の上限200文字に収める", async () => {
    const { persona } = await newPlayerWithPersona();
    const answers = [{ questionText: "問".repeat(200), answer: "答".repeat(200) }];
    expect((await createWorld(worldRequest(persona.id, { answers }))).res.status).toBe(201);
    const [fact] = await factsOf(persona.id);
    expect(fact.content).toBe(`${"問".repeat(80)}：${"答".repeat(100)}`);
    expect(fact.content.length).toBeLessThanOrEqual(200);
  });

  it("回答を項目に足したら人物像の updatedAt が進み、足さなければ変えない", async () => {
    const { persona } = await newPlayerWithPersona();
    const updatedAt = async () => (await prisma.persona.findUniqueOrThrow({ where: { id: persona.id } })).updatedAt.getTime();
    const created = await updatedAt();
    await createWorld(worldRequest(persona.id));
    expect(await updatedAt()).toBe(created);
    await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }));
    expect(await updatedAt()).toBeGreaterThan(created);
  });

  it("同じ回答で世界線を何度作っても項目は増やさない。否定した項目と同じ回答なら、あらためて確認済みとして足す", async () => {
    const { persona } = await newPlayerWithPersona();
    const answers = [
      { questionText: "Q1", answer: "A1" },
      { questionText: "Q1", answer: "A1" },
    ];
    await createWorld(worldRequest(persona.id, { answers }));
    await createWorld(worldRequest(persona.id, { answers }));
    expect((await factsOf(persona.id)).map((f) => f.content)).toEqual(["Q1：A1"]);

    await prisma.personaFact.updateMany({ where: { personaId: persona.id }, data: { status: "REJECTED" } });
    await createWorld(worldRequest(persona.id, { answers }));
    expect((await factsOf(persona.id)).map((f) => [f.content, f.status])).toEqual([
      ["Q1：A1", "REJECTED"],
      ["Q1：A1", "CONFIRMED"],
    ]);
  });

  it("AIのエラーはコードのまま返し、世界線も回答も保存しない", async () => {
    const { persona, playerId } = await newPlayerWithPersona();
    vi.spyOn(ai, "createInitialWorld").mockRejectedValue(new AiError("AI_BUSY", "混雑"));
    const { res, json } = await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }));
    expect(res.status).toBe(429);
    expect(json.error.code).toBe("AI_BUSY");
    expect(await prisma.world.count({ where: { playerId } })).toBe(0);
    expect(await prisma.personaFact.count({ where: { personaId: persona.id } })).toBe(0);
  });

  it("他のプレイヤーの人物像・Cookie無しは 404（AIを呼ばず、何も保存しない）", async () => {
    const { persona } = await newPlayerWithPersona();
    const spy = vi.spyOn(ai, "createInitialWorld");
    const other = await prisma.player.create({ data: {} });
    for (const as of [other.id, null]) {
      actAs(as);
      const { res } = await createWorld(worldRequest(persona.id));
      expect(res.status).toBe(404);
    }
    expect(spy).not.toHaveBeenCalled();
    expect(await prisma.world.count({ where: { personaId: persona.id } })).toBe(0);
  });

  it("契約に合わない入力は 400（ルール無し・未知の項目）", async () => {
    const { persona } = await newPlayerWithPersona();
    for (const body of [worldRequest(persona.id, { rules: [] }), worldRequest(persona.id, { extra: 1 })]) {
      const { res, json } = await createWorld(body);
      expect(res.status).toBe(400);
      expect(json.error.code).toBe("VALIDATION_ERROR");
    }
  });
});

describe("gameStartDate", () => {
  it("作った日の朝9時（日本時間）", () => {
    expect(gameStartDate(new Date("2026-12-06T20:00:00Z"))).toBe("2026-12-07T09:00:00+09:00");
    expect(gameStartDate(new Date("2026-12-06T10:00:00Z"))).toBe("2026-12-06T09:00:00+09:00");
  });
});

describe("createWorld の回答の項目", () => {
  it("複数の回答は、送った順に並ぶ", async () => {
    const { persona } = await newPlayerWithPersona();
    const answers = ["z", "y", "x", "w", "v"].map((a) => ({ questionText: `質問${a}`, answer: a }));
    expect((await createWorld(worldRequest(persona.id, { answers }))).res.status).toBe(201);
    expect((await factsOf(persona.id)).map((f) => f.content)).toEqual(answers.map((a) => `${a.questionText}：${a.answer}`));
    // 画面が受け取る人物像（getCurrentPersona）でも同じ順
    const { GET } = await import("@/app/api/personas/current/route");
    const current = await (await GET(new Request("http://localhost/api/personas/current"))).json();
    expect(current.facts.map((f: { content: string }) => f.content)).toEqual(answers.map((a) => `${a.questionText}：${a.answer}`));
  });

  it("切り詰めの境目に絵文字があっても文字化けさせず、同じ回答で2回作っても増やさない", async () => {
    const { persona } = await newPlayerWithPersona();
    const answers = [{ questionText: `${"a".repeat(79)}😀x`, answer: `${"b".repeat(99)}😀` }];
    for (let i = 0; i < 2; i++) expect((await createWorld(worldRequest(persona.id, { answers }))).res.status).toBe(201);
    const facts = await factsOf(persona.id);
    expect(facts.map((f) => f.content)).toEqual([`${"a".repeat(79)}：${"b".repeat(99)}`]);
    expect(facts[0].content).not.toContain("\uFFFD");
  });

  it("同じ内容のAIの推測（未確認）があれば、新しく足さずに本人の入力・確認済みにし、AIにも確認済みとして渡す", async () => {
    const { persona } = await newPlayerWithPersona();
    const inferred = await prisma.personaFact.create({
      data: { personaId: persona.id, category: "value", content: "Q：A", source: "AI_INFERENCE", status: "UNCONFIRMED" },
    });
    const before = (await prisma.persona.findUniqueOrThrow({ where: { id: persona.id } })).updatedAt.getTime();
    const spy = vi.spyOn(ai, "createInitialWorld");
    expect((await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }))).res.status).toBe(201);

    expect((await factsOf(persona.id)).map(({ id, content, source, status }) => ({ id, content, source, status }))).toEqual([
      { id: inferred.id, content: "Q：A", source: "USER", status: "CONFIRMED" },
    ]);
    expect((await prisma.persona.findUniqueOrThrow({ where: { id: persona.id } })).updatedAt.getTime()).toBeGreaterThan(before);
    expect(spy.mock.calls[0][0].persona.facts.filter((f) => f.content === "Q：A")).toEqual([
      expect.objectContaining({ id: inferred.id, source: "user", status: "confirmed" }),
    ]);
  });

  it("長い回答も、AIには切り詰めずに全文を渡す（保存する項目だけを切り詰める）", async () => {
    const { persona } = await newPlayerWithPersona();
    const spy = vi.spyOn(ai, "createInitialWorld");
    const answers = [{ questionText: "問".repeat(120), answer: `${"答".repeat(150)}だから行く` }];
    expect((await createWorld(worldRequest(persona.id, { answers }))).res.status).toBe(201);

    expect((await factsOf(persona.id)).map((f) => f.content)).toEqual([`${"問".repeat(80)}：${"答".repeat(100)}`]);
    const contents = spy.mock.calls[0][0].persona.facts.map((f) => f.content);
    expect(contents).toContain(`${"問".repeat(120)}：${"答".repeat(150)}だから行く`);
    expect(contents).not.toContain(`${"問".repeat(80)}：${"答".repeat(100)}`);
  });

  it("先頭100文字が同じで結論だけが違う回答も、AIには別々に全文を渡す（保存する項目は切り詰めると同じなので1件）", async () => {
    const { persona } = await newPlayerWithPersona();
    const spy = vi.spyOn(ai, "createInitialWorld");
    const answers = [
      { questionText: "Q", answer: `${"迷".repeat(100)}けれど行く` },
      { questionText: "Q", answer: `${"迷".repeat(100)}ので行かない` },
    ];
    expect((await createWorld(worldRequest(persona.id, { answers }))).res.status).toBe(201);

    const contents = spy.mock.calls[0][0].persona.facts.map((f) => f.content);
    expect(contents).toEqual(expect.arrayContaining(answers.map((a) => `Q：${a.answer}`)));
    expect(contents.filter((c) => c.startsWith("Q："))).toHaveLength(2);
    expect((await factsOf(persona.id)).map((f) => f.content)).toEqual([`Q：${"迷".repeat(100)}`]);
  });

  it("前に作った世界線の回答と先頭100文字だけ同じ回答は、保存済みの項目を重ねず、AIには今回の全文を渡す", async () => {
    const { persona } = await newPlayerWithPersona();
    await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: `${"迷".repeat(100)}けれど行く` }] }));
    const spy = vi.spyOn(ai, "createInitialWorld");
    await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: `${"迷".repeat(100)}ので行かない` }] }));

    const contents = spy.mock.calls[0][0].persona.facts.map((f) => f.content);
    expect(contents.filter((c) => c.startsWith("Q："))).toEqual([`Q：${"迷".repeat(100)}ので行かない`]);
    expect(await factsOf(persona.id)).toHaveLength(1);
  });

  it("既に確認済みの項目と同じ回答は、AIに渡す人物像でも重ねない", async () => {
    const { persona } = await newPlayerWithPersona();
    await prisma.personaFact.create({ data: { personaId: persona.id, category: "value", content: "Q：A", source: "USER", status: "CONFIRMED" } });
    const spy = vi.spyOn(ai, "createInitialWorld");
    await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }));
    expect(spy.mock.calls[0][0].persona.facts.filter((f) => f.content === "Q：A")).toHaveLength(1);
  });
});

describe("planAnswerFacts", () => {
  const fact = (id: string, content: string, status: "CONFIRMED" | "UNCONFIRMED" | "REJECTED") => ({ id, content, status });
  it("確認済みは何もしない・未確認は確認済みにする・無い（否定だけ）なら足す。同じ内容の回答は1つにする", () => {
    const existing = [fact("1", "済", "CONFIRMED"), fact("2", "未", "UNCONFIRMED"), fact("3", "否", "REJECTED"), fact("4", "未", "UNCONFIRMED")];
    expect(planAnswerFacts(existing, ["済", "未", "否", "新", "新", "未"])).toEqual({ confirm: ["2"], create: ["否", "新"] });
  });
  it("同じ内容で確認済みと未確認の両方があれば、何もしない", () => {
    expect(planAnswerFacts([fact("1", "x", "UNCONFIRMED"), fact("2", "x", "CONFIRMED")], ["x"])).toEqual({ confirm: [], create: [] });
  });
});

describe("cutText", () => {
  it("指定の文字数までにし、絵文字の途中で切れたらその半端な1文字を落とす", () => {
    expect(cutText("abcdef", 3)).toBe("abc");
    expect(cutText("ab", 3)).toBe("ab");
    expect(cutText("ab😀", 3)).toBe("ab");
    expect(cutText("ab😀", 4)).toBe("ab😀");
    expect(cutText("😀😀", 1)).toBe("");
  });
});

describe("toWorldDetail（B-6 の取得でも使う）", () => {
  const at = (iso: string) => new Date(iso);
  function node(id: string, parentId: string | null, turn: number, createdAt: string, choiceTaken: unknown = null) {
    const state = { ...sampleState(), turn };
    return { id, parentId, turn, state, choiceTaken, createdAt: at(createdAt) } as unknown as Parameters<typeof toWorldDetail>[0]["nodes"][number];
  }
  it("ターン順（同じなら作った順・ID順）に並べ、出来事のタイトルと取った行動を返す", () => {
    const detail = toWorldDetail({
      id: "w",
      personaId: "p",
      title: "t",
      premise: "p",
      createdAt: at("2026-12-01T00:00:00Z"),
      updatedAt: at("2026-12-02T00:00:00Z"),
      nodes: [
        node("c", "a", 2, "2026-12-01T00:00:03Z", { type: "free_text", text: "走る" }),
        node("b2", "a", 2, "2026-12-01T00:00:02Z", { type: "choice", choiceId: "c1", label: "打ち明ける", intent: "内部用" }),
        node("a", null, 0, "2026-12-01T00:00:00Z"),
        node("b1", "a", 2, "2026-12-01T00:00:02Z", { type: "choice", choiceId: "c2", label: "黙る" }),
      ],
    });
    expect(WorldDetail.parse(detail)).toEqual(detail);
    expect(detail.rootNodeId).toBe("a");
    expect(detail.nodes.map((n) => n.id)).toEqual(["a", "b1", "b2", "c"]);
    expect(detail.nodes[0].eventTitle).toBeNull();
    expect(detail.nodes[1].eventTitle).toBe("友人の前で使う");
    // 選択肢の intent（内部の材料）は返さない
    expect(detail.nodes[2].choiceTaken).toEqual({ type: "choice", choiceId: "c1", label: "打ち明ける" });
    expect(detail.nodes[3].choiceTaken).toEqual({ type: "free_text", text: "走る" });
  });
  it("最初のターンが無い世界線は壊れているので、例外にする", () => {
    expect(() =>
      toWorldDetail({ id: "w", personaId: "p", title: "t", premise: "p", createdAt: at("2026-12-01T00:00:00Z"), updatedAt: at("2026-12-01T00:00:00Z"), nodes: [node("b", "a", 1, "2026-12-01T00:00:00Z")] }),
    ).toThrow();
  });
});

describe("悪用への備え", () => {
  it("JSON以外の本文（別サイトのフォームなど）は 400 で、AIを呼ばず何も保存しない", async () => {
    const { persona, playerId } = await newPlayerWithPersona();
    const setupSpy = vi.spyOn(ai, "proposeWorldSetup");
    const worldSpy = vi.spyOn(ai, "createInitialWorld");
    expect((await proposeSetup({ personaId: persona.id, premise }, "text/plain")).res.status).toBe(400);
    expect((await createWorld(worldRequest(persona.id), "text/plain")).res.status).toBe(400);
    expect(setupSpy).not.toHaveBeenCalled();
    expect(worldSpy).not.toHaveBeenCalled();
    expect(await prisma.world.count({ where: { playerId } })).toBe(0);
  });

  it("AIを待つ間に持ち主でなくなった人物像には、世界線も回答も保存しない", async () => {
    const { persona, playerId } = await newPlayerWithPersona();
    const other = await prisma.player.create({ data: {} });
    const original = ai.createInitialWorld.bind(ai);
    vi.spyOn(ai, "createInitialWorld").mockImplementation(async (input) => {
      await prisma.persona.update({ where: { id: persona.id }, data: { playerId: other.id } });
      return original(input);
    });
    const { res } = await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }));
    expect(res.status).toBe(404);
    expect(await prisma.world.count({ where: { OR: [{ playerId }, { playerId: other.id }] } })).toBe(0);
    expect(await prisma.personaFact.count({ where: { personaId: persona.id } })).toBe(0);
  });

  /** AIが生成している間に、別のタブで本人が項目を「違う」にする（ほかの操作もできる） */
  function duringGeneration(action: () => Promise<unknown>) {
    const original = ai.createInitialWorld.bind(ai);
    vi.spyOn(ai, "createInitialWorld").mockImplementation(async (input) => {
      await action();
      return original(input);
    });
  }

  it("AIに渡した項目が生成を待つ間に否定されたら、生成結果を捨てて何も保存せず、再試行できるエラー（AI_INVALID_OUTPUT）にする", async () => {
    const { persona, playerId } = await newPlayerWithPersona();
    const fact = await prisma.personaFact.create({
      data: { personaId: persona.id, category: "daily", content: "夜型の生活", source: "AI_INFERENCE", status: "CONFIRMED" },
    });
    duringGeneration(() => prisma.personaFact.update({ where: { id: fact.id }, data: { status: "REJECTED" } }));
    const before = (await prisma.persona.findUniqueOrThrow({ where: { id: persona.id } })).updatedAt.getTime();

    const { res, json } = await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }));
    expect(res.status).toBe(502);
    expect(json.error.code).toBe("AI_INVALID_OUTPUT");
    expect(await prisma.world.count({ where: { playerId } })).toBe(0);
    expect((await factsOf(persona.id)).map((f) => [f.content, f.status])).toEqual([["夜型の生活", "REJECTED"]]);
    expect((await prisma.persona.findUniqueOrThrow({ where: { id: persona.id } })).updatedAt.getTime()).toBe(before);

    // 否定したあとに作り直せば、否定した項目を使わずに作れる
    vi.restoreAllMocks();
    const spy = vi.spyOn(ai, "createInitialWorld");
    expect((await createWorld(worldRequest(persona.id))).res.status).toBe(201);
    expect(spy.mock.calls[0][0].persona.facts.find((f) => f.id === fact.id)?.status).toBe("rejected");
  });

  it("同意した送り先が今の送り先と違えば、AIを呼ばずに 428 CONSENT_REQUIRED（世界線も回答も保存しない）", async () => {
    const { persona, playerId } = await newPlayerWithPersona();
    const generate = vi.spyOn(ai, "createInitialWorld");
    const req = post("/api/worlds", worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }));
    req.headers.set("x-worldline-consent", "consent-v2:another-provider");
    const res = await worldPOST(req);
    expect(res.status).toBe(428);
    expect((await res.json()).error.code).toBe("CONSENT_REQUIRED");
    expect(generate).not.toHaveBeenCalled();
    expect(await prisma.world.count({ where: { playerId } })).toBe(0);
    expect(await factsOf(persona.id)).toEqual([]);
  });

  it("AIに渡した項目が生成を待つ間に修正されたら（同じIDで内容が変わる）、古い内容の生成結果を保存しない", async () => {
    const { persona, playerId } = await newPlayerWithPersona();
    const fact = await prisma.personaFact.create({
      data: { personaId: persona.id, category: "daily", content: "夜型の生活", source: "AI_INFERENCE", status: "UNCONFIRMED" },
    });
    // 項目の「修正する」（updatePersonaFact の edit）と同じ書き換え
    duringGeneration(() => prisma.personaFact.update({ where: { id: fact.id }, data: { content: "朝型の生活", source: "USER", status: "CONFIRMED" } }));

    const { res, json } = await createWorld(worldRequest(persona.id));
    expect(res.status).toBe(502);
    expect(json.error.code).toBe("AI_INVALID_OUTPUT");
    expect(await prisma.world.count({ where: { playerId } })).toBe(0);
  });

  it("AIに渡した項目が生成を待つ間に「合っている」になっただけなら（内容は同じ）、作り直させない", async () => {
    const { persona } = await newPlayerWithPersona();
    const fact = await prisma.personaFact.create({
      data: { personaId: persona.id, category: "daily", content: "夜型の生活", source: "AI_INFERENCE", status: "UNCONFIRMED" },
    });
    duringGeneration(() => prisma.personaFact.update({ where: { id: fact.id }, data: { status: "CONFIRMED" } }));
    expect((await createWorld(worldRequest(persona.id))).res.status).toBe(201);
  });

  it("回答と同じ内容の項目（未確認・確認済み）が生成を待つ間に否定されても、世界線も回答も保存しない", async () => {
    for (const status of ["UNCONFIRMED", "CONFIRMED"] as const) {
      const { persona, playerId } = await newPlayerWithPersona();
      const fact = await prisma.personaFact.create({
        data: { personaId: persona.id, category: "value", content: "Q：A", source: "AI_INFERENCE", status },
      });
      duringGeneration(() => prisma.personaFact.update({ where: { id: fact.id }, data: { status: "REJECTED" } }));
      const { res } = await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }));
      expect(res.status).toBe(502);
      expect(await prisma.world.count({ where: { playerId } })).toBe(0);
      expect((await factsOf(persona.id)).map(({ id, status }) => ({ id, status }))).toEqual([{ id: fact.id, status: "REJECTED" }]);
      vi.restoreAllMocks();
    }
  });

  it("生成を待つ間に足されて否定された項目でも、回答と同じ内容なら（AIには回答として渡したので）保存しない", async () => {
    const { persona, playerId } = await newPlayerWithPersona();
    duringGeneration(() =>
      prisma.personaFact.create({ data: { personaId: persona.id, category: "value", content: "Q：A", source: "AI_INFERENCE", status: "REJECTED" } }),
    );
    expect((await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }))).res.status).toBe(502);
    expect(await prisma.world.count({ where: { playerId } })).toBe(0);
  });

  it("AIに渡していない項目（生成を待つ間に足されたもの・送る前から否定していたもの）の否定では、作り直させない", async () => {
    const { persona } = await newPlayerWithPersona();
    await prisma.personaFact.create({ data: { personaId: persona.id, category: "daily", content: "前から否定", source: "AI_INFERENCE", status: "REJECTED" } });
    duringGeneration(() =>
      prisma.personaFact.create({ data: { personaId: persona.id, category: "daily", content: "待つ間の推測", source: "AI_INFERENCE", status: "REJECTED" } }),
    );
    expect((await createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }))).res.status).toBe(201);
    expect((await factsOf(persona.id)).map((f) => [f.content, f.status])).toEqual([
      ["前から否定", "REJECTED"],
      ["待つ間の推測", "REJECTED"],
      ["Q：A", "CONFIRMED"],
    ]);
  });

  it("AIを待つ間に同じ回答が保存されたら、保存を待って読み直し、同じ項目を2回保存しない", async () => {
    const { persona } = await newPlayerWithPersona();
    let creation: Promise<{ res: Response; json: unknown }> | undefined;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM personas WHERE id = ${persona.id} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      creation = createWorld(worldRequest(persona.id, { answers: [{ questionText: "Q", answer: "A" }] }));
      await waitUntilBlockedBy(pid);
      await tx.personaFact.create({ data: { personaId: persona.id, category: "value", content: "Q：A", source: "USER", status: "CONFIRMED" } });
    });
    expect((await creation!).res.status).toBe(201);
    expect((await factsOf(persona.id)).map((f) => f.content)).toEqual(["Q：A"]);
  });
});
