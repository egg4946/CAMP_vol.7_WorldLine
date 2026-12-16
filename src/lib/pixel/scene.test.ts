import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { PublicWorldState } from "@/contracts/schemas";
import { footYFor, pickBackground, pickCast, SCENE_IMAGES_READY, type SceneBackground } from "./scene";

type State = z.infer<typeof PublicWorldState>;
type EventRecord = State["eventHistory"][number];
type Character = State["characters"][number];

function event(overrides: Partial<EventRecord> = {}): EventRecord {
  return {
    id: "e-1",
    turn: 1,
    at: "2026-12-08T12:00:00+09:00",
    title: "出来事",
    summary: "何かが起きた",
    category: "daily",
    causeEventIds: [],
    outcome: null,
    ...overrides,
  };
}

function character(id: string, name: string, trust: number): Character {
  return {
    id,
    name,
    role: "友人",
    relationship: { description: "", recentChanges: [] },
    trust,
    registeredPersonId: null,
  };
}

const NOON = "2026-12-08T12:00:00+09:00";
const NIGHT = "2026-12-08T21:30:00+09:00";
const SPRING_NOON = "2027-04-02T12:00:00+09:00";

describe("pickBackground", () => {
  it("「家族」は部屋の言葉として扱わない", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "家族と話した" })).toBe("town");
  });

  it("最新の出来事が world_change なら unreal（夜の時刻でも）", () => {
    expect(pickBackground({ eventHistory: [event({ category: "world_change" })], currentDate: NIGHT, narrative: "部屋で" })).toBe(
      "unreal",
    );
  });

  it("19:00〜翌4:59 で屋外なら night、部屋の言葉があれば夜は room_night", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "駅前を歩いた" })).toBe("night");
    expect(pickBackground({ eventHistory: [], currentDate: "2026-12-08T04:59:00+09:00", narrative: "" })).toBe("night");
    expect(pickBackground({ eventHistory: [], currentDate: "2026-12-08T05:00:00+09:00", narrative: "" })).toBe("town");
    expect(pickBackground({ eventHistory: [], currentDate: "2026-12-08T19:00:00+09:00", narrative: "" })).toBe("night");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "自分の部屋で考えた" })).toBe("room_night");
    expect(pickBackground({ eventHistory: [], currentDate: "2026-12-08T05:00:00+09:00", narrative: "自分の部屋で考えた" })).toBe("room");
  });

  it("駅・電車の言葉なら station（駅の絵は桜が咲いているので3〜4月だけ）、夜は屋外として night", () => {
    expect(pickBackground({ eventHistory: [], currentDate: SPRING_NOON, narrative: "駅のホームで電車を待った" })).toBe("station");
    expect(pickBackground({ eventHistory: [event({ title: "改札で" })], currentDate: SPRING_NOON, narrative: "" })).toBe("station");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "駅前を歩いた" })).toBe("night");
  });

  it("駅の中は店や屋内として indoor のまま", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "駅の中の売店に寄った" })).toBe("indoor");
  });

  it("公園・川沿いの言葉なら park、夜は park_night", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "公園のベンチに座った" })).toBe("park");
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "川沿いを歩いた" })).toBe("park");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "河川敷で話した" })).toBe("park_night");
  });

  it("名前に「川」が入っていても公園にしない", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "小川さんと話した" })).toBe("town");
  });

  it("夜でも、学校や店の言葉があればそちらを使う（夜にするのは部屋と屋外だけ）", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "会社に残った" })).toBe("campus");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "カフェに入った" })).toBe("indoor");
  });

  it("言葉で選ぶ（最新の出来事のタイトル・要約と物語から探す）", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "部屋に戻った" })).toBe("room");
    expect(pickBackground({ eventHistory: [event({ title: "大学のゼミ" })], currentDate: NOON, narrative: "" })).toBe("campus");
    expect(pickBackground({ eventHistory: [event({ summary: "カフェで待ち合わせた" })], currentDate: NOON, narrative: "" })).toBe(
      "indoor",
    );
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "空を見上げた" })).toBe("town");
  });

  it("古い出来事の言葉は使わない（最新の出来事だけ）", () => {
    const history = [event({ id: "e-1", title: "大学で" }), event({ id: "e-2", title: "散歩" })];
    expect(pickBackground({ eventHistory: history, currentDate: NOON, narrative: "" })).toBe("town");
  });

  it("出来事が0件でも動く", () => {
    expect(pickBackground({ eventHistory: [], currentDate: NOON, narrative: "" })).toBe("town");
  });

  it("日時の形が違えば夜とは判定しない", () => {
    expect(pickBackground({ eventHistory: [], currentDate: "ある夜", narrative: "" })).toBe("town");
  });
});

describe("pickBackground の季節", () => {
  it("駅の絵は桜が咲いているので、3〜4月以外の昼は街（town）にする", () => {
    expect(pickBackground({ eventHistory: [], currentDate: "2027-03-01T12:00:00+09:00", narrative: "駅で" })).toBe("station");
    expect(pickBackground({ eventHistory: [], currentDate: "2027-04-30T12:00:00+09:00", narrative: "駅で" })).toBe("station");
    expect(pickBackground({ eventHistory: [], currentDate: "2027-01-16T09:00:00+09:00", narrative: "駅前の人混みを歩く" })).toBe("town");
    expect(pickBackground({ eventHistory: [], currentDate: "2027-05-01T12:00:00+09:00", narrative: "駅で" })).toBe("town");
  });

  it("夜は季節に関係なく night", () => {
    expect(pickBackground({ eventHistory: [], currentDate: "2027-04-02T21:00:00+09:00", narrative: "駅で" })).toBe("night");
    expect(pickBackground({ eventHistory: [], currentDate: NIGHT, narrative: "駅で" })).toBe("night");
  });
});

describe("footYFor", () => {
  const all: SceneBackground[] = ["room", "room_night", "town", "campus", "indoor", "station", "park", "park_night", "night", "unreal"];

  it("どの背景でも、人物（高さ24px）が場面（320×128）の中に収まる", () => {
    for (const background of all) {
      const y = footYFor(background);
      expect(Number.isInteger(y)).toBe(true);
      expect(y - 24).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(128);
    }
  });

  it("画像の無い背景は、仮の背景の地面（下から24px）に立つ", () => {
    for (const background of all) {
      if (!SCENE_IMAGES_READY[background]) expect(footYFor(background)).toBe(104);
    }
  });
});

describe("pickCast", () => {
  const people = [character("a", "タク", 40), character("b", "ミサキ", 90), character("c", "先生", 70), character("d", "店長", 10)];

  it("物語に名前が出てくる人を最大3人（登場人物の順）", () => {
    const cast = pickCast(people, "店長とタクとミサキと先生が集まった");
    expect(cast.map((c) => c.id)).toEqual(["a", "b", "c"]);
  });

  it("出てこなければ信頼の高い順に2人", () => {
    expect(pickCast(people, "ひとりで考えた").map((c) => c.id)).toEqual(["b", "c"]);
  });

  it("0人なら空", () => {
    expect(pickCast([], "タク")).toEqual([]);
  });
});
