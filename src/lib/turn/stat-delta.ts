/** 主人公の数値の増減（前のターンとの差）。前が無ければ出さない */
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
