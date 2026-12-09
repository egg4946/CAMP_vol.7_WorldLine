/**
 * B-2：人物像の作成・取得・変更（createPersona / getCurrentPersona / updatePersona）。
 * DBは本物を使う。テストごとに新しいプレイヤーを作り、そのプレイヤーのデータだけを見る。
 */
// テストの道具を最初に読み込む（テスト用のDBが無いとき、@/server/db より先にここで止めるため）
import { actAs, actWithRawCookie, cookieJar, issuedPlayerId, jsonRequest, routeContext } from "@/server/testing/api";
import { afterAll, describe, expect, it, vi } from "vitest";
import { PLAYER_COOKIE as OPENAPI_PLAYER_COOKIE } from "@/contracts/openapi";
import { Persona } from "@/contracts/schemas";
import { prisma } from "@/server/db";
import { PLAYER_COOKIE } from "@/server/player";
import { PATCH } from "./[personaId]/route";
import { GET } from "./current/route";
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

const profile = {
  occupation: "大学生",
  interests: ["ゲーム", "プログラミング"],
  values: ["自由"],
};

async function create(body: unknown = profile) {
  const res = await POST(jsonRequest("POST", "/api/personas", body));
  return { res, json: await res.json() };
}

/** 新しいプレイヤーとして人物像を作り、そのプレイヤーとして振る舞う */
async function newPlayerWithPersona(body: unknown = profile) {
  actAs(null);
  const { res, json } = await create(body);
  expect(res.status).toBe(201);
  const playerId = issuedPlayerId();
  if (!playerId) throw new Error("Cookieが発行されていません");
  actAs(playerId);
  return { playerId, persona: Persona.parse(json) };
}

async function current() {
  const res = await GET(jsonRequest("GET", "/api/personas/current"));
  return { res, json: await res.json() };
}

async function patch(personaId: string, body: unknown) {
  const res = await PATCH(jsonRequest("PATCH", `/api/personas/${personaId}`, body), routeContext({ personaId }));
  return { res, json: await res.json() };
}

describe("プレイヤーのCookie", () => {
  it("Cookieの名前はOpenAPIの記載と同じ", () => {
    expect(PLAYER_COOKIE).toBe(OPENAPI_PLAYER_COOKIE);
  });
});

describe("createPersona", () => {
  it("Cookieが無ければプレイヤーを作ってCookieを発行し、201で人物像を返す（項目は空・既定値が入る）", async () => {
    actAs(null);
    const { res, json } = await create({ ...profile, occupation: "  大学生  " });
    expect(res.status).toBe(201);
    const persona = Persona.parse(json);
    expect(persona).toMatchObject({
      occupation: "大学生",
      dailyLife: "",
      storyPreference: { realism: 70, surprise: 50, conflict: 40 },
      people: [],
      facts: [],
    });

    const issued = cookieJar.issued.find((c) => c.name === PLAYER_COOKIE);
    expect(issued?.options).toMatchObject({ httpOnly: true, path: "/" });
    const row = await prisma.persona.findUniqueOrThrow({ where: { id: persona.id } });
    expect(row.playerId).toBe(issued?.value);
  });

  it("身近な人にはサーバーがIDを付ける", async () => {
    const { persona } = await newPlayerWithPersona({
      ...profile,
      people: [
        { nickname: "タク", relation: "friend", note: "お調子者" },
        { nickname: "母", relation: "family" },
      ],
    });
    expect(persona.people).toHaveLength(2);
    expect(persona.people[0]).toMatchObject({ nickname: "タク", relation: "friend", note: "お調子者" });
    expect(persona.people[1]).toMatchObject({ nickname: "母", relation: "family", note: "" });
    expect(new Set(persona.people.map((p) => p.id)).size).toBe(2);
  });

  it("有効なCookieがあれば、同じプレイヤーで作り、Cookieを発行し直さない", async () => {
    const { playerId } = await newPlayerWithPersona();
    const { res, json } = await create({ ...profile, occupation: "会社員" });
    expect(res.status).toBe(201);
    expect(cookieJar.issued).toHaveLength(0);
    const row = await prisma.persona.findUniqueOrThrow({ where: { id: json.id } });
    expect(row.playerId).toBe(playerId);
  });

  it("CookieのプレイヤーがDBにいない・形が不正なら、新しいプレイヤーを発行する", async () => {
    for (const raw of ["00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
      actWithRawCookie(raw);
      const { res } = await create();
      expect(res.status).toBe(201);
      const issued = issuedPlayerId();
      expect(issued).toBeDefined();
      expect(issued).not.toBe(raw);
    }
  });

  it("別サイトのフォーム（Content-Type: text/plain）からのPOSTは 400 で、プレイヤーを作らずCookieも発行しない", async () => {
    actAs(null);
    const create = vi.spyOn(prisma.player, "create");
    // <form enctype="text/plain"> は「項目名=値」を送る。項目名と値を細工すると、本文がJSONとして読める
    const body = '{"occupation":"x","interests":["a"],"values":["b"],"dailyLife":"=' + '"}';
    expect(JSON.parse(body)).toMatchObject({ occupation: "x", dailyLife: "=" });
    const res = await POST(new Request("http://localhost/api/personas", { method: "POST", headers: { "Content-Type": "text/plain" }, body }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    expect(issuedPlayerId()).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
    create.mockRestore();
  });

  it("契約に合わない入力は 400 VALIDATION_ERROR（未知の項目・身近な人の未知の項目・空の職業）", async () => {
    actAs(null);
    for (const body of [
      { ...profile, unknown: 1 },
      { ...profile, people: [{ nickname: "タク", relation: "friend", realName: "山田" }] },
      { ...profile, occupation: "   " },
    ]) {
      const { res, json } = await create(body);
      expect(res.status).toBe(400);
      expect(json.error.code).toBe("VALIDATION_ERROR");
    }
    expect(cookieJar.issued).toHaveLength(0);
  });
});

describe("getCurrentPersona", () => {
  it("Cookieが無い・不正なら 404 NOT_FOUND", async () => {
    actAs(null);
    expect((await current()).res.status).toBe(404);
    actWithRawCookie("not-a-uuid");
    const { res, json } = await current();
    expect(res.status).toBe(404);
    expect(json.error.code).toBe("NOT_FOUND");
  });

  it("人物像をまだ作っていないプレイヤーは 404", async () => {
    const player = await prisma.player.create({ data: {} });
    actAs(player.id);
    expect((await current()).res.status).toBe(404);
  });

  it("自分の人物像のうち、いちばん新しいものを返す", async () => {
    await newPlayerWithPersona();
    const { json: second } = await create({ ...profile, occupation: "会社員" });
    const { res, json } = await current();
    expect(res.status).toBe(200);
    expect(json.id).toBe(second.id);
    expect(json.occupation).toBe("会社員");
  });

  it("他のプレイヤーの人物像は返さない", async () => {
    await newPlayerWithPersona({ ...profile, occupation: "他人" });
    const player = await prisma.player.create({ data: {} });
    actAs(player.id);
    expect((await current()).res.status).toBe(404);
  });
});

describe("updatePersona", () => {
  it("送った項目だけを変え、ほかは変えない", async () => {
    const { persona } = await newPlayerWithPersona({ ...profile, dailyLife: "課題に追われている" });
    const { res, json } = await patch(persona.id, { occupation: " 会社員 ", storyPreference: { realism: 10, surprise: 20, conflict: 30 } });
    expect(res.status).toBe(200);
    expect(json).toMatchObject({
      id: persona.id,
      occupation: "会社員",
      interests: profile.interests,
      dailyLife: "課題に追われている",
      storyPreference: { realism: 10, surprise: 20, conflict: 30 },
    });
  });

  it("身近な人は送った一覧で置き換える（id付きは更新・無しは追加・送らなかった人は消える）", async () => {
    const { persona } = await newPlayerWithPersona({
      ...profile,
      people: [
        { nickname: "タク", relation: "friend" },
        { nickname: "母", relation: "family" },
      ],
    });
    const [taku] = persona.people;
    const { res, json } = await patch(persona.id, {
      people: [
        { id: taku.id, nickname: "タクヤ", relation: "school_work", note: "同じゼミ" },
        { nickname: "先輩A", relation: "senior_junior" },
      ],
    });
    expect(res.status).toBe(200);
    const updated = Persona.parse(json);
    expect(updated.people).toHaveLength(2);
    expect(updated.people[0]).toEqual({ id: taku.id, nickname: "タクヤ", relation: "school_work", note: "同じゼミ" });
    expect(updated.people[1]).toMatchObject({ nickname: "先輩A", relation: "senior_junior", note: "" });
    expect(updated.people[1].id).not.toBe(persona.people[1].id);

    const cleared = await patch(persona.id, { people: [] });
    expect(cleared.json.people).toEqual([]);
  });

  it("同時の変更は順番に処理する（消した人を、同時に届いた更新で復活させない）", async () => {
    for (let i = 0; i < 5; i++) {
      const { persona } = await newPlayerWithPersona({ ...profile, people: [{ nickname: "タク", relation: "friend" }] });
      const id = persona.people[0].id;
      const [clear, update] = await Promise.all([
        patch(persona.id, { people: [] }),
        patch(persona.id, { people: [{ id, nickname: "タクヤ", relation: "friend" }] }),
      ]);
      // 「消す」が先なら更新は CONFLICT、「更新」が先ならそのあと消える。どちらでも最後は誰もいない
      expect(clear.res.status).toBe(200);
      expect([200, 409]).toContain(update.res.status);
      expect((await current()).json.people).toEqual([]);
    }
  });

  it("身近な人を省略すると変えない", async () => {
    const { persona } = await newPlayerWithPersona({ ...profile, people: [{ nickname: "タク", relation: "friend" }] });
    const { json } = await patch(persona.id, { values: ["仲間"] });
    expect(json.people).toEqual(persona.people);
  });

  it("その人物像に無い身近な人の id は 409 CONFLICT（何も変えない）", async () => {
    const { persona } = await newPlayerWithPersona({ ...profile, people: [{ nickname: "タク", relation: "friend" }] });
    const { res, json } = await patch(persona.id, {
      occupation: "会社員",
      people: [{ id: "no-such-person", nickname: "誰か", relation: "other" }],
    });
    expect(res.status).toBe(409);
    expect(json.error.code).toBe("CONFLICT");
    expect((await current()).json).toMatchObject({ occupation: "大学生", people: persona.people });
  });

  it("他の人物像の身近な人の id も、無い id と同じく 409 CONFLICT（他人の人かどうかを区別しない。設計書 6.3）", async () => {
    const theirs = await newPlayerWithPersona({ ...profile, people: [{ nickname: "他人の友人", relation: "friend" }] });
    const mine = await newPlayerWithPersona({ ...profile, people: [{ nickname: "タク", relation: "friend" }] });
    const other = await patch(mine.persona.id, { people: [{ id: theirs.persona.people[0].id, nickname: "x", relation: "friend" }] });
    const missing = await patch(mine.persona.id, { people: [{ id: "no-such-person", nickname: "x", relation: "friend" }] });
    expect(other.res.status).toBe(409);
    expect(other.json.error.code).toBe("CONFLICT");
    expect(other.json.error.message).toBe(missing.json.error.message);
  });

  it("未知の項目だけの変更は 400 VALIDATION_ERROR（設計書 6.3）", async () => {
    const { persona } = await newPlayerWithPersona();
    const { res, json } = await patch(persona.id, { nickname: "x" });
    expect(res.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_ERROR");
  });

  it("同じ id を2回送ると 400 VALIDATION_ERROR、空の変更も 400", async () => {
    const { persona } = await newPlayerWithPersona({ ...profile, people: [{ nickname: "タク", relation: "friend" }] });
    const id = persona.people[0].id;
    const dup = await patch(persona.id, {
      people: [
        { id, nickname: "A", relation: "friend" },
        { id, nickname: "B", relation: "friend" },
      ],
    });
    expect(dup.res.status).toBe(400);
    expect(dup.json.error.code).toBe("VALIDATION_ERROR");
    expect((await patch(persona.id, {})).res.status).toBe(400);
  });

  it("他のプレイヤーの人物像・Cookie無しは 404 NOT_FOUND（変更しない）", async () => {
    const { persona } = await newPlayerWithPersona();
    const other = await prisma.player.create({ data: {} });
    actAs(other.id);
    const { res, json } = await patch(persona.id, { occupation: "乗っ取り" });
    expect(res.status).toBe(404);
    expect(json.error.code).toBe("NOT_FOUND");
    actAs(null);
    expect((await patch(persona.id, { occupation: "乗っ取り" })).res.status).toBe(404);
    const row = await prisma.persona.findUniqueOrThrow({ where: { id: persona.id } });
    expect(row.occupation).toBe("大学生");
  });

  it("存在しない人物像は 404", async () => {
    await newPlayerWithPersona();
    expect((await patch("no-such-persona", { occupation: "会社員" })).res.status).toBe(404);
  });
});
