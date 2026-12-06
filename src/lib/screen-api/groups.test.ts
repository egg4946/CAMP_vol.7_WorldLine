import { describe, expect, it } from "vitest";
import { endpoints, type EndpointId } from "@/contracts/endpoints";
import type { EndpointDefinition } from "@/contracts/endpoint";
import { decideMode, GROUPS, groupOf, isGroupReady, type ApiGroup } from "./groups";

const NONE_READY: Record<ApiGroup, boolean> = { P: false, F: false, W: false, T: false };
const ALL_READY: Record<ApiGroup, boolean> = { P: true, F: true, W: true, T: true };

function availableOnly(ids: EndpointId[]) {
  return (e: EndpointDefinition) => (ids.includes(e.id as EndpointId) ? "available" : "planned") as "planned" | "available";
}

describe("GROUPS", () => {
  it("契約の全エンドポイント（getHealth 以外）が、ちょうど1つのグループに入る", () => {
    const ids = Object.values(endpoints)
      .map((e) => e.id)
      .filter((id) => id !== "getHealth");
    for (const id of ids) {
      const owners = Object.values(GROUPS).filter((g) => g.endpoints.some((e) => e.id === id));
      expect(owners, id).toHaveLength(1);
    }
    const grouped = Object.values(GROUPS).flatMap((g) => g.endpoints.map((e) => e.id));
    expect(grouped.sort()).toEqual([...ids].sort());
  });

  it("groupOf はエンドポイントの属するグループを返す", () => {
    expect(groupOf("createPersona")).toBe("P");
    expect(groupOf("inferPersonaFacts")).toBe("F");
    expect(groupOf("getWorldNode")).toBe("W");
    expect(groupOf("advanceWorldNode")).toBe("T");
  });
});

describe("isGroupReady", () => {
  const P_IDS: EndpointId[] = ["createPersona", "getCurrentPersona", "updatePersona"];
  const W_IDS: EndpointId[] = ["createWorldSetup", "createWorld", "listWorlds", "getWorld", "getWorldNode"];

  it("グループの一部だけが available なら false", () => {
    expect(isGroupReady("W", availableOnly([...P_IDS, "getWorldNode"]))).toBe(false);
  });

  it("前提のグループが planned なら false", () => {
    expect(isGroupReady("W", availableOnly(W_IDS))).toBe(false);
  });

  it("グループと前提のグループがすべて available なら true", () => {
    expect(isGroupReady("W", availableOnly([...P_IDS, ...W_IDS]))).toBe(true);
    expect(isGroupReady("P", availableOnly(P_IDS))).toBe(true);
  });

  it("T は W の前提の P まで見る", () => {
    expect(isGroupReady("T", availableOnly([...W_IDS, "advanceWorldNode"]))).toBe(false);
    expect(isGroupReady("T", availableOnly([...P_IDS, ...W_IDS, "advanceWorldNode"]))).toBe(true);
  });

  it("どのAPIも available でなければ、どのグループも false（今の契約に頼らない）", () => {
    for (const g of ["P", "F", "W", "T"] as const) expect(isGroupReady(g, availableOnly([]))).toBe(false);
  });
});

describe("J-1 の組み合わせ（P と W だけ available）", () => {
  const P_IDS: EndpointId[] = ["createPersona", "getCurrentPersona", "updatePersona"];
  const W_IDS: EndpointId[] = ["createWorldSetup", "createWorld", "listWorlds", "getWorld", "getWorldNode"];
  const availabilityOf = availableOnly([...P_IDS, ...W_IDS]);
  const ready = { P: isGroupReady("P", availabilityOf), F: isGroupReady("F", availabilityOf), W: isGroupReady("W", availabilityOf), T: isGroupReady("T", availabilityOf) };
  const modeOf = (group: ApiGroup) => decideMode({ group, ready, production: false, forceFake: false });

  it("P・W は本物、F は固定データ、T は準備中", () => {
    expect(modeOf("P")).toBe("real");
    expect(modeOf("W")).toBe("real");
    expect(modeOf("F")).toBe("fake");
    expect(modeOf("T")).toBe("unavailable");
  });
});

describe("decideMode", () => {
  const base = { production: false, forceFake: false };

  it("W が本物で T が planned なら T は unavailable", () => {
    expect(decideMode({ ...base, group: "T", ready: { P: true, F: false, W: true, T: false } })).toBe("unavailable");
  });

  it("P が本物で F が planned なら F は fake", () => {
    expect(decideMode({ ...base, group: "F", ready: { ...NONE_READY, P: true } })).toBe("fake");
  });

  it("W が planned で P が本物なら W は fake", () => {
    expect(decideMode({ ...base, group: "W", ready: { ...NONE_READY, P: true } })).toBe("fake");
  });

  it("ready のグループは real", () => {
    expect(decideMode({ ...base, group: "P", ready: { ...NONE_READY, P: true } })).toBe("real");
  });

  it("本番では ready でないグループは unavailable", () => {
    expect(decideMode({ group: "F", ready: { ...NONE_READY, P: true }, production: true, forceFake: false })).toBe("unavailable");
    expect(decideMode({ group: "P", ready: NONE_READY, production: true, forceFake: false })).toBe("unavailable");
  });

  it("forceFake は、全グループが ready でも fake（開発中）", () => {
    for (const g of ["P", "F", "W", "T"] as const) {
      expect(decideMode({ group: g, ready: ALL_READY, production: false, forceFake: true })).toBe("fake");
    }
  });

  it("本番では forceFake でも real か unavailable", () => {
    expect(decideMode({ group: "P", ready: ALL_READY, production: true, forceFake: true })).toBe("real");
    expect(decideMode({ group: "T", ready: NONE_READY, production: true, forceFake: true })).toBe("unavailable");
  });
});
