/**
 * ドット絵の場面の組み立て（設計書 6.4）。背景と並べる人物はプログラムが選ぶ（AIは使わない）。
 */
import type { z } from "zod";
import type { PublicWorldState } from "@/contracts/schemas";
import { splitParagraphs } from "@/lib/engine/tidy";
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

type KeywordBackground = Exclude<SceneBackground, "room_night" | "park_night" | "town" | "night" | "unreal">;

/**
 * 言葉で選ぶ背景（上から順に探す）。専用の絵がある場所（銀行・病院・教室・駅の改札内）を先に探す
 * （「家に帰った」のような言い方で、病院の場面が部屋にならないように）
 */
const KEYWORDS: ReadonlyArray<readonly [KeywordBackground, readonly string[]]> = [
  ["bank-atm", ["銀行", "ATM", "ＡＴＭ"]],
  ["hospital-waiting", ["病院", "待合室", "クリニック"]],
  ["classroom", ["教室", "黒板"]],
  ["station-concourse", ["改札", "駅の中", "駅構内", "券売機"]],
  ["room", ["部屋", "自室", "自宅", "実家", "家に", "家で"]],
  ["campus", ["大学", "学校", "会社", "職場", "オフィス", "ラウンジ", "図書館", "キャンパス", "研究室", "学食"]],
  ["indoor", ["店", "カフェ", "レストラン"]],
  ["station", ["駅", "電車", "改札", "線路"]],
  // 「川」だけだと人の名前（小川さんなど）に当たるので、場所を表す言い方だけにする
  ["park", ["公園", "川沿い", "川辺", "河川敷", "土手"]],
];

/**
 * 場所ではなく活動を表す言葉。同じ文に場所の言葉が無いときだけ使う
 * （「自宅でオンライン講義を受けた」を教室にしないため。2026-12-19 試遊の修正のレビュー）
 */
const ACTIVITY_KEYWORDS: ReadonlyArray<readonly [KeywordBackground, readonly string[]]> = [
  ["hospital-waiting", ["診察"]],
  ["classroom", ["授業", "放課後", "講義"]],
];

/** 言葉から背景を探す。placesOnly なら、はっきり書かれた場所の言葉だけを見る（活動の言葉は使わない） */
function findBackground(text: string, placesOnly = false): KeywordBackground | null {
  for (const list of placesOnly ? [KEYWORDS] : [KEYWORDS, ACTIVITY_KEYWORDS]) {
    for (const [background, words] of list) {
      if (words.some((w) => text.includes(w))) return background;
    }
  }
  return null;
}

/**
 * 文（「。」と改行で分ける）を後ろから探す。先に場所の言葉だけで探し、無ければ行動の言葉で探す（placesOnly なら場所だけ）。
 * 段落の前のほうで否定とともに出た場所（「大学の講義もない」）より、主人公が最後にいる場所を使うため（設計書 2026-12-19 試遊2回目 6）
 */
function findBackgroundFromEnd(text: string, placesOnly = false): KeywordBackground | null {
  const sentences = text.split(/[。\n]/).filter((s) => s.trim() !== "").reverse();
  for (const s of sentences) {
    const place = findBackground(s, true);
    if (place) return place;
  }
  if (placesOnly) return null;
  for (const s of sentences) {
    const background = findBackground(s);
    if (background) return background;
  }
  return null;
}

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
  const night = isNight(input.currentDate);
  const fit = (background: KeywordBackground): SceneBackground => {
    if (night) return AT_NIGHT[background] ?? background;
    return fitsSeason(background, input.currentDate) ? background : "town";
  };
  // 主人公が最後にいた場所を描くため、本文の最後の段落（本文の表示と同じ、空行で分けた段落）を先に探し、
  // 次に主人公の最新の行動の記録、無ければ全体から探す（設計書 2026-12-19 試遊の修正 5）。
  // 世界の出来事の記録は主人公のいない場面のことがあるので、行動の記録より先には使わない
  const lastParagraph = splitParagraphs(input.narrative).at(-1) ?? "";
  // 異変（world_change）のあとは、最後の段落にはっきり書かれた場所があるときだけその場所にし、無ければ異変の背景にする
  if (latest?.category === "world_change") {
    const place = findBackgroundFromEnd(lastParagraph, true);
    return place ? fit(place) : "unreal";
  }
  const lastAction = input.eventHistory.findLast((e) => e.outcome !== null);
  const action = [lastAction?.title ?? "", lastAction?.summary ?? ""].join("\n");
  const fromLast = findBackgroundFromEnd(lastParagraph);
  if (fromLast) return fit(fromLast);
  for (const text of [action, [latest?.title ?? "", latest?.summary ?? "", input.narrative].join("\n")]) {
    const background = findBackground(text);
    if (background) return fit(background);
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

/**
 * 言葉で選ぶ演出（上から順に探す。異変を天候より先にし、出すのは1つだけ）。outdoorOnly は屋外の背景だけに出す。
 * 時間停止は、実際に止まった言い方だけ（「時間を止められる」や能力の名前は、その世界では毎ターン出てくるため使わない）。
 * 雨・雪は、降っている言い方だけ（「雨上がり」に当たらないように）
 */
const EFFECT_PATTERNS: ReadonlyArray<{ effect: SceneEffect; pattern: RegExp; outdoorOnly: boolean }> = [
  { effect: "time-stop", pattern: /(時間|時)(を止め|が止ま)(?!られ)/, outdoorOnly: false },
  { effect: "sky-rift", pattern: /裂け目|空が割れ|空に亀裂/, outdoorOnly: false },
  { effect: "floating-debris", pattern: /宙に浮|浮かび上が|浮き上が/, outdoorOnly: false },
  { effect: "snow", pattern: /雪[がのに]|吹雪|粉雪|雪景色/, outdoorOnly: true },
  { effect: "rain", pattern: /雨[がのに粒音]|土砂降り|小雨|大雨|にわか雨/, outdoorOnly: true },
  { effect: "fog", pattern: /霧/, outdoorOnly: true },
];

/** 天候の演出を重ねる屋外の背景（屋内の絵に雨や雪を降らせない） */
const OUTDOOR: ReadonlySet<SceneBackground> = new Set(["town", "station", "park", "park_night", "night", "unreal"]);

/** 背景に重ねる演出を、最新の出来事と物語の言葉から選ぶ（AIは使わない）。無ければ null */
export function pickEffect(input: { eventHistory: State["eventHistory"]; narrative: string; background: SceneBackground }): SceneEffect | null {
  const latest = input.eventHistory.at(-1);
  const text = [latest?.title ?? "", latest?.summary ?? "", input.narrative].join("\n");
  const outdoor = OUTDOOR.has(input.background);
  const hit = EFFECT_PATTERNS.find(({ pattern, outdoorOnly }) => (outdoor || !outdoorOnly) && pattern.test(text));
  return hit?.effect ?? null;
}

/**
 * 床に置く小物（public/scenes/props/<名前>.png。docs/scene-assets.md）。
 * 背景には机の高さの情報が無いので、机の上に置く小物（スマートフォン・マグカップなど）は使わない
 */
export type SceneProp =
  | "suitcase"
  | "cardboard-boxes"
  | "cardboard-boxes-open"
  | "parcel"
  | "paper-bag"
  | "backpack"
  | "umbrella"
  | "umbrella-folded"
  | "barricade"
  | "traffic-cone"
  | "bicycle";

/** 小物の原寸（px） */
export const SCENE_PROP_SIZES: Record<SceneProp, { width: number; height: number }> = {
  suitcase: { width: 13, height: 21 },
  "cardboard-boxes": { width: 27, height: 17 },
  "cardboard-boxes-open": { width: 27, height: 17 },
  parcel: { width: 15, height: 11 },
  "paper-bag": { width: 12, height: 15 },
  backpack: { width: 12, height: 15 },
  umbrella: { width: 22, height: 17 },
  "umbrella-folded": { width: 22, height: 17 },
  barricade: { width: 38, height: 17 },
  "traffic-cone": { width: 10, height: 13 },
  bicycle: { width: 28, height: 17 },
};

/**
 * 言葉で選ぶ小物（上から順に探し、置くのは1つだけ）。outdoorOnly は屋外の背景だけに置く。
 * indoor があれば、屋内の背景ではそちらを置く（傘は屋内では閉じた傘）
 */
const PROP_PATTERNS: ReadonlyArray<{ prop: SceneProp; pattern: RegExp; outdoorOnly?: boolean; indoor?: SceneProp }> = [
  { prop: "barricade", pattern: /通行止め|規制線|立入禁止|立ち入り禁止/, outdoorOnly: true },
  // 「コーンスープ」に当たらないよう、コーンは呼び方を限る
  { prop: "traffic-cone", pattern: /工事中|工事現場|交通コーン|カラーコーン/, outdoorOnly: true },
  { prop: "cardboard-boxes-open", pattern: /(段ボール|ダンボール|箱)を開け|開封/ },
  { prop: "cardboard-boxes", pattern: /引っ越し|段ボール|ダンボール/ },
  { prop: "parcel", pattern: /小包|荷物が届|宅配/ },
  { prop: "suitcase", pattern: /キャリーケース|スーツケース|旅行/ },
  { prop: "paper-bag", pattern: /紙袋|買い物|お土産|おみやげ/ },
  { prop: "backpack", pattern: /リュック|バックパック/ },
  { prop: "umbrella", pattern: /傘/, indoor: "umbrella-folded" },
  { prop: "bicycle", pattern: /自転車/, outdoorOnly: true },
];

/** 床に置く小物を、最新の出来事と物語の言葉から選ぶ（AIは使わない）。無ければ null */
export function pickProp(input: { eventHistory: State["eventHistory"]; narrative: string; background: SceneBackground }): SceneProp | null {
  const latest = input.eventHistory.at(-1);
  const text = [latest?.title ?? "", latest?.summary ?? "", input.narrative].join("\n");
  const outdoor = OUTDOOR.has(input.background);
  const hit = PROP_PATTERNS.find(({ pattern, outdoorOnly }) => (outdoor || !outdoorOnly) && pattern.test(text));
  if (!hit) return null;
  return !outdoor && hit.indoor ? hit.indoor : hit.prop;
}

/** 小物と人物のあいだ（px） */
const PROP_GAP = 8;

/** 小物の置き場所：下辺を足元にそろえ、並んだ人物の右（peopleRight）に間をあけて置く。右にはみ出すなら場面の中に収める */
export function placeProp(input: { prop: SceneProp; footY: number; peopleRight: number }): { x: number; y: number; width: number; height: number } {
  const { width, height } = SCENE_PROP_SIZES[input.prop];
  return { x: Math.min(input.peopleRight + PROP_GAP, 320 - width), y: input.footY - height, width, height };
}

/** 場面に並べる人物：物語に名前が出てくる人を最大3人。出てこなければ誰も並べない（その場にいない人を描かない。設計書 2026-12-19 試遊の修正 5） */
export function pickCast(characters: State["characters"], narrative: string): State["characters"] {
  return characters.filter((c) => c.name !== "" && narrative.includes(c.name)).slice(0, 3);
}
