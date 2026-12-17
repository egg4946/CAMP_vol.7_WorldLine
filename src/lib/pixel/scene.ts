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
  | "unreal"
  // 追加の背景（docs/scene-assets.md）。ファイル名のまま
  | "classroom"
  | "hospital-waiting"
  | "bank-atm"
  | "station-concourse";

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
  classroom: true,
  "hospital-waiting": true,
  "bank-atm": true,
  "station-concourse": true,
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
  // 追加の背景は、素材の説明（docs/scene-assets.md）の足元の高さ
  classroom: 116,
  "hospital-waiting": 115,
  "bank-atm": 115,
  "station-concourse": 116,
};

/** 人物の足が着く位置（y）。画像が無い背景は仮の背景の地面に合わせる */
export function footYFor(background: SceneBackground): number {
  return SCENE_IMAGES_READY[background] ? IMAGE_FOOT_Y[background] : PLACEHOLDER_FOOT_Y;
}

/**
 * 言葉で選ぶ背景（上から順に探す）。専用の絵がある場所（銀行・病院・教室・駅の改札内）を先に探す
 * （「家に帰った」のような言い方で、病院の場面が部屋にならないように）
 */
const KEYWORDS: ReadonlyArray<readonly [Exclude<SceneBackground, "room_night" | "park_night" | "town" | "night" | "unreal">, readonly string[]]> = [
  ["bank-atm", ["銀行", "ATM", "ＡＴＭ"]],
  ["hospital-waiting", ["病院", "診察", "待合室", "クリニック"]],
  ["classroom", ["教室", "黒板", "授業", "放課後"]],
  ["station-concourse", ["改札", "駅の中", "駅構内", "券売機"]],
  ["room", ["部屋", "自宅", "実家", "家に", "家で"]],
  ["campus", ["大学", "学校", "会社", "職場", "オフィス"]],
  ["indoor", ["店", "カフェ", "レストラン"]],
  ["station", ["駅", "電車", "改札", "線路"]],
  // 「川」だけだと人の名前（小川さんなど）に当たるので、場所を表す言い方だけにする
  ["park", ["公園", "川沿い", "川辺", "河川敷", "土手"]],
];

/**
 * 夜（19:00〜翌4:59）の背景。夕暮れの絵がある部屋と公園はそれを使い、駅は屋外として夜の街にする
 * （駅の改札内も、窓の外が昼のホームなので夜の街にする）
 */
const AT_NIGHT: Partial<Record<SceneBackground, SceneBackground>> = {
  room: "room_night",
  park: "park_night",
  station: "night",
  "station-concourse": "night",
};

function isNight(currentDate: string): boolean {
  const hour = gameHour(currentDate);
  return hour !== null && (hour >= 19 || hour < 5);
}

/** 桜が描かれている絵（駅・駅の改札内の窓の外） */
const SPRING_ONLY: ReadonlySet<SceneBackground> = new Set(["station", "station-concourse"]);

/** 桜が描かれている絵は、3〜4月以外の昼は季節が合わないので街の絵にする（月が読めなければそのまま） */
function fitsSeason(background: SceneBackground, currentDate: string): boolean {
  if (!SPRING_ONLY.has(background)) return true;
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

/** 背景に重ねる演出（public/scenes/overlays/<名前>.png。320×128 の透過画像。docs/scene-assets.md） */
export type SceneEffect = "time-stop" | "sky-rift" | "floating-debris" | "snow" | "rain" | "fog";

/** 演出の呼び方（場面の読み上げに使う） */
export const SCENE_EFFECT_LABELS: Record<SceneEffect, string> = {
  "time-stop": "時間停止",
  "sky-rift": "空の裂け目",
  "floating-debris": "浮遊物",
  snow: "雪",
  rain: "雨",
  fog: "霧",
};

/** 言葉で選ぶ演出（上から順に探す。異変を天候より先にし、出すのは1つだけ）。outdoorOnly は屋外の背景だけに出す */
const EFFECT_KEYWORDS: ReadonlyArray<{ effect: SceneEffect; words: readonly string[]; outdoorOnly: boolean }> = [
  { effect: "time-stop", words: ["時間停止", "時間が止ま", "時間を止め", "時が止ま", "時を止め"], outdoorOnly: false },
  { effect: "sky-rift", words: ["裂け目", "空が割れ", "空に亀裂"], outdoorOnly: false },
  { effect: "floating-debris", words: ["宙に浮", "浮かび上が", "浮き上が"], outdoorOnly: false },
  // 「雨上がり」のような、降っていない言い方に当たらないよう、降っている言い方だけにする
  { effect: "snow", words: ["雪が", "雪の", "雪に", "吹雪", "粉雪", "雪景色"], outdoorOnly: true },
  { effect: "rain", words: ["雨が", "雨の", "雨に", "雨粒", "雨音", "土砂降り", "小雨", "大雨", "にわか雨"], outdoorOnly: true },
  { effect: "fog", words: ["霧"], outdoorOnly: true },
];

/** 天候の演出を重ねる屋外の背景（屋内の絵に雨や雪を降らせない） */
const OUTDOOR: ReadonlySet<SceneBackground> = new Set(["town", "station", "park", "park_night", "night", "unreal"]);

/** 背景に重ねる演出を、最新の出来事と物語の言葉から選ぶ（AIは使わない）。無ければ null */
export function pickEffect(input: { eventHistory: State["eventHistory"]; narrative: string; background: SceneBackground }): SceneEffect | null {
  const latest = input.eventHistory.at(-1);
  const text = [latest?.title ?? "", latest?.summary ?? "", input.narrative].join("\n");
  const outdoor = OUTDOOR.has(input.background);
  const hit = EFFECT_KEYWORDS.find(({ words, outdoorOnly }) => (outdoor || !outdoorOnly) && words.some((w) => text.includes(w)));
  return hit?.effect ?? null;
}

/** 場面に並べる人物：物語に名前が出てくる人を最大3人、出てこなければ信頼の高い順に2人 */
export function pickCast(characters: State["characters"], narrative: string): State["characters"] {
  const named = characters.filter((c) => c.name !== "" && narrative.includes(c.name));
  if (named.length > 0) return named.slice(0, 3);
  return [...characters].sort((a, b) => b.trust - a.trust).slice(0, 2);
}
