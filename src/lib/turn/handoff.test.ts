import { describe, expect, it, vi } from "vitest";
import type { WorldNode } from "@/lib/screen-api";
import { clearTurnHandoff, loadTurnNode, peekTurnHandoff, setTurnHandoff } from "./handoff";

const node = { id: "n2", worldId: "w1" } as WorldNode;
const stats = { stamina: 1, morale: 2, reputation: 3, mastery: 4 };
const trust = { "npc-a": 40 };

describe("handoff", () => {
  it("peek は何度呼んでも同じ値を返す（消さない）、worldId か nodeId が違えば null", () => {
    setTurnHandoff({ worldId: "w1", node, prevStats: stats, prevTrust: trust });
    expect(peekTurnHandoff("w1", "n2")).toEqual({ node, prevStats: stats, prevTrust: trust });
    expect(peekTurnHandoff("w1", "n2")).toEqual({ node, prevStats: stats, prevTrust: trust });
    expect(peekTurnHandoff("w2", "n2")).toBeNull();
    expect(peekTurnHandoff("w1", "n3")).toBeNull();
  });

  it("違う ID の clear では消えない、clear のあとは null", () => {
    setTurnHandoff({ worldId: "w1", node, prevStats: null, prevTrust: null });
    clearTurnHandoff("w1", "other");
    expect(peekTurnHandoff("w1", "n2")).not.toBeNull();
    clearTurnHandoff("w1", "n2");
    expect(peekTurnHandoff("w1", "n2")).toBeNull();
  });
});

describe("loadTurnNode", () => {
  it("受け渡しがあれば fetchNode を呼ばず fromHandoff: true", async () => {
    const fetchNode = vi.fn(async () => node);
    const peek = () => ({ node, prevStats: stats, prevTrust: trust });
    await expect(loadTurnNode("w1", "n2", { peek, fetchNode })).resolves.toEqual({ node, prevStats: stats, prevTrust: trust, fromHandoff: true });
    expect(fetchNode).not.toHaveBeenCalled();
  });

  it("無ければ fetchNode を1回呼び prevStats・prevTrust は null", async () => {
    const fetchNode = vi.fn(async () => node);
    await expect(loadTurnNode("w1", "n2", { peek: () => null, fetchNode })).resolves.toEqual({ node, prevStats: null, prevTrust: null, fromHandoff: false });
    expect(fetchNode).toHaveBeenCalledTimes(1);
    expect(fetchNode).toHaveBeenCalledWith("w1", "n2");
  });
});
