/**
 * 新しいターンへ移るときの受け渡し（モジュールの中の変数。ページの移動をまたいで残り、再読み込みでは消える）。
 * done.node をそのまま表示に使い、getWorldNode を呼び直さないため。
 */
import type { WorldNode } from "@/lib/screen-api";
import type { Stats, Trust } from "./stat-delta";

type Handoff = { worldId: string; node: WorldNode; prevStats: Stats | null; prevTrust: Trust | null };

let current: Handoff | null = null;

export function setTurnHandoff(h: Handoff): void {
  current = h;
}

/** 読むだけで消さない（Strict Mode の採用されない描画が先に読んでも、次の描画で同じ値が読める） */
export function peekTurnHandoff(worldId: string, nodeId: string): { node: WorldNode; prevStats: Stats | null; prevTrust: Trust | null } | null {
  if (!current || current.worldId !== worldId || current.node.id !== nodeId) return null;
  return { node: current.node, prevStats: current.prevStats, prevTrust: current.prevTrust };
}

/** 表示が確定したあと（useEffect の中）で呼ぶ。一致するときだけ消す */
export function clearTurnHandoff(worldId: string, nodeId: string): void {
  if (current && current.worldId === worldId && current.node.id === nodeId) current = null;
}

export async function loadTurnNode(
  worldId: string,
  nodeId: string,
  deps: { peek: typeof peekTurnHandoff; fetchNode(worldId: string, nodeId: string): Promise<WorldNode> },
): Promise<{ node: WorldNode; prevStats: Stats | null; prevTrust: Trust | null; fromHandoff: boolean }> {
  const handed = deps.peek(worldId, nodeId);
  if (handed) return { ...handed, fromHandoff: true };
  return { node: await deps.fetchNode(worldId, nodeId), prevStats: null, prevTrust: null, fromHandoff: false };
}
