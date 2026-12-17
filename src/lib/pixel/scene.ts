/**
 * ドット絵の場面の組み立て（設計書 6.4）。背景と並べる人物はプログラムが選ぶ（AIは使わない）。
 */
import type { z } from "zod";
import type { PublicWorldState } from "@/contracts/schemas";
import { gameHour, gameMonth } from "./game-date";

type State = z.infer<typeof PublicWorldState>;

/** room_night・park_night は夜（19:00〜翌4:59）の部屋・公園（夕暮れの絵） */
export type SceneBackground =
  | "room"
  | "room_night"
  | "town"
  | "campus"
  | "indoor"
  | "station"
  | "park"
  | "park_night"
  | "night"
  | "unreal";

/** 背景のPNG（public/scenes/<名前>.png）を置いたら true にする。false の間は仮の背景（SVG）を使う */
export const SCENE_IMAGES_READY: Record<SceneBackground, boolean> = {
  room: true,
  room_night: true,
  town: true,
  campus: true,
  indoor: true,
  station: true,
  park: true,
  park_night: true,
  night: true,
  unreal: true,
};

/** 仮の背景（SVG）で人物の足が着く位置（地面の線は下から24px） */
const PLACEHOLDER_FOOT_Y = 128 - 24;

/**
 * 背景の画像ごとの、人物の足が着く位置（320×128 の中の y）。
 * 描いてもらった絵は床や道の高さが少しずつ違うので、絵ごとに床・歩道の上に立つ位置を決める。
 */
const IMAGE_FOOT_Y: Record<SceneBackground, number> = {
  room: 117,
  room_night: 117,
  town: 112,
  campus: 115,
  indoor: 115,
  station: 104,
  park: 115,
  park_night: 115,
  night: 112,
  unreal: 112,
};

/** 人物の足が着く位置（y）。画像が無い背景は仮の背景の地面に合わせる */
export function footYFor(background: SceneBackground): number {
  return SCENE_IMAGES_READY[background] ? IMAGE_FOOT_Y[background] : PLACEHOLDER_FOOT_Y;
}

/** 言葉で選ぶ背景（上から順に探す） */
const KEYWORDS: ReadonlyArray<readonly [Exclude<SceneBackground, "room_night" | "park_night" | "town" | "night" | "unreal">, readonly string[]]> = [
  ["room", ["部屋", "自宅", "実家", "家に", "家で"]],
  ["campus", ["大学", "学校", "教室", "会社", "職場", "オフィス"]],
  ["indoor", ["店", "カフェ", "レストラン", "病院", "駅の中"]],
  ["station", ["駅", "電車", "改札", "線路"]],
  // 「川」だけだと人の名前（小川さんなど）に当たるので、場所を表す言い方だけにする
  ["park", ["公園", "川沿い", "川辺", "河川敷", "土手"]],
];

/** 夜（19:00〜翌4:59）の背景。夕暮れの絵がある部屋と公園はそれを使い、駅は屋外として夜の街にする */
const AT_NIGHT: Partial<Record<SceneBackground, SceneBackground>> = {
  room: "room_night",
  park: "park_night",
  station: "night",
};

function isNight(currentDate: string): boolean {
  const hour = gameHour(currentDate);
  return hour !== null && (hour >= 19 || hour < 5);
}

/** 駅の絵は桜が咲いている。3〜4月以外の昼は、季節が合わないので街の絵にする（月が読めなければ駅のまま） */
function fitsSeason(background: SceneBackground, currentDate: string): boolean {
  if (background !== "station") return true;
  const month = gameMonth(currentDate);
  return month === null || month === 3 || month === 4;
}

export function pickBackground(input: {
  eventHistory: State["eventHistory"];
  currentDate: string;
  narrative: string;
}): SceneBackground {
  const latest = input.eventHistory.at(-1);
  if (latest?.category === "world_change") return "unreal";

  const text = [latest?.title ?? "", latest?.summary ?? "", input.narrative].join("\n");
  const night = isNight(input.currentDate);
  for (const [background, words] of KEYWORDS) {
    if (!words.some((w) => text.includes(w))) continue;
    if (night) return AT_NIGHT[background] ?? background;
    return fitsSeason(background, input.currentDate) ? background : "town";
  }
  return night ? "night" : "town";
}

/** 場面に並べる人物：物語に名前が出てくる人を最大3人、出てこなければ信頼の高い順に2人 */
export function pickCast(characters: State["characters"], narrative: string): State["characters"] {
  const named = characters.filter((c) => c.name !== "" && narrative.includes(c.name));
  if (named.length > 0) return named.slice(0, 3);
  return [...characters].sort((a, b) => b.trust - a.trust).slice(0, 2);
}
