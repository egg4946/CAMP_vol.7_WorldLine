/**
 * ドット絵の場面の組み立て（設計書 6.4）。背景と並べる人物はプログラムが選ぶ（AIは使わない）。
 */
import type { z } from "zod";
import type { PublicWorldState } from "@/contracts/schemas";
import { gameHour } from "./game-date";

type State = z.infer<typeof PublicWorldState>;

export type SceneBackground = "room" | "town" | "campus" | "indoor" | "night" | "unreal";

/** 背景のPNG（public/scenes/<名前>.png）を置いたら true にする。false の間は仮の背景（SVG）を使う */
export const SCENE_IMAGES_READY: Record<SceneBackground, boolean> = {
  room: false,
  town: false,
  campus: false,
  indoor: false,
  night: false,
  unreal: false,
};

/** 言葉で選ぶ背景（上から順に探す） */
const KEYWORDS: ReadonlyArray<readonly [Exclude<SceneBackground, "town" | "night" | "unreal">, readonly string[]]> = [
  ["room", ["部屋", "自宅", "実家", "家に", "家で"]],
  ["campus", ["大学", "学校", "教室", "会社", "職場", "オフィス"]],
  ["indoor", ["店", "カフェ", "レストラン", "病院", "駅の中"]],
];

function isNight(currentDate: string): boolean {
  const hour = gameHour(currentDate);
  return hour !== null && (hour >= 19 || hour < 5);
}

export function pickBackground(input: {
  eventHistory: State["eventHistory"];
  currentDate: string;
  narrative: string;
}): SceneBackground {
  const latest = input.eventHistory.at(-1);
  if (latest?.category === "world_change") return "unreal";

  const text = [latest?.title ?? "", latest?.summary ?? "", input.narrative].join("\n");
  for (const [background, words] of KEYWORDS) {
    if (words.some((w) => text.includes(w))) return background;
  }
  return isNight(input.currentDate) ? "night" : "town";
}

/** 場面に並べる人物：物語に名前が出てくる人を最大3人、出てこなければ信頼の高い順に2人 */
export function pickCast(characters: State["characters"], narrative: string): State["characters"] {
  const named = characters.filter((c) => c.name !== "" && narrative.includes(c.name));
  if (named.length > 0) return named.slice(0, 3);
  return [...characters].sort((a, b) => b.trust - a.trust).slice(0, 2);
}
