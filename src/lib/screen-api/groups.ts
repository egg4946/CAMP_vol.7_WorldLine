/**
 * APIのグループと、本物／固定データ／準備中の判定（設計書 7.1）。
 * 切り替えの判定はこのグループ判定だけ（個々のAPIの availability では判定しない）。
 */
import type { EndpointDefinition } from "@/contracts/endpoint";
import { endpoints, type EndpointId } from "@/contracts/endpoints";

export type ApiGroup = "P" | "F" | "W" | "T";

export const GROUPS: Record<ApiGroup, { endpoints: EndpointDefinition[]; requires: ApiGroup[] }> = {
  P: { endpoints: [endpoints.createPersona, endpoints.getCurrentPersona, endpoints.updatePersona], requires: [] },
  F: { endpoints: [endpoints.inferPersonaFacts, endpoints.createPersonaFact, endpoints.updatePersonaFact], requires: ["P"] },
  W: {
    endpoints: [endpoints.createWorldSetup, endpoints.createWorld, endpoints.listWorlds, endpoints.getWorld, endpoints.getWorldNode],
    requires: ["P"],
  },
  T: { endpoints: [endpoints.advanceWorldNode], requires: ["W"] },
};

export function groupOf(endpointId: EndpointId): ApiGroup {
  for (const [group, def] of Object.entries(GROUPS) as [ApiGroup, (typeof GROUPS)[ApiGroup]][]) {
    if (def.endpoints.some((e) => e.id === endpointId)) return group;
  }
  throw new Error(`グループに属さないエンドポイントです：${endpointId}`);
}

type AvailabilityOf = (e: EndpointDefinition) => "planned" | "available";

/** グループと、前提のグループ（さらにその前提も）の全APIが available か */
export function isGroupReady(group: ApiGroup, availabilityOf: AvailabilityOf = (e) => e.availability): boolean {
  const def = GROUPS[group];
  if (!def.endpoints.every((e) => availabilityOf(e) === "available")) return false;
  return def.requires.every((g) => isGroupReady(g, availabilityOf));
}

export type SourceMode = "real" | "fake" | "unavailable";

/** 上から順に見る（唯一のルール） */
export function decideMode(input: {
  group: ApiGroup;
  ready: Record<ApiGroup, boolean>;
  production: boolean;
  forceFake: boolean;
}): SourceMode {
  const { group, ready, production, forceFake } = input;
  if (!production && forceFake) return "fake";
  if (ready[group]) return "real";
  if (production) return "unavailable";
  if (group === "T" && ready.W) return "unavailable";
  return "fake";
}
