/** 主人公の数値・登場人物の信頼の増減（前のターンとの差）。前が無ければ出さない */
import type { z } from "zod";
import type { PublicWorldState } from "@/contracts/schemas";
import type { Stat } from "@/lib/engine/schema";

export type Stats = z.infer<typeof PublicWorldState>["protagonist"]["stats"];

export function statDeltas(prev: Stats | null, next: Stats): Record<Stat, number> | null {
  if (prev === null) return null;
  return {
    stamina: next.stamina - prev.stamina,
    morale: next.morale - prev.morale,
    reputation: next.reputation - prev.reputation,
    mastery: next.mastery - prev.mastery,
  };
}

/** 登場人物ごとの信頼（ID → 0〜100） */
export type Trust = Record<string, number>;

export function trustOf(characters: { id: string; trust: number }[]): Trust {
  return Object.fromEntries(characters.map((c) => [c.id, c.trust]));
}

/** 登場人物の信頼の増減（前のターンとの差）。前が無ければ出さない。前のターンにいなかった人は含めない */
export function trustDeltas(prev: Trust | null, characters: { id: string; trust: number }[]): Trust | null {
  if (prev === null) return null;
  return Object.fromEntries(characters.filter((c) => Object.hasOwn(prev, c.id)).map((c) => [c.id, c.trust - prev[c.id]]));
}
