/**
 * 送信中のターンの入力一式（設計書 7.2）。sessionStorage の wl.pendingAdvance に置き、
 * 送り直しはいつもこの一式（requestId・action・timeSkip）をそのまま使う。
 */
import { z } from "zod";
import { AdvanceRequest, Id } from "@/contracts/schemas";
import { TimeSkip } from "@/lib/engine/schema";
import { readJson, writeJson, type KeyValueStore } from "@/lib/browser-storage";

const PENDING_KEY = "wl.pendingAdvance";

const PendingSchema = z.object({
  worldId: Id,
  nodeId: Id,
  requestId: z.uuid(),
  action: AdvanceRequest.shape.action,
  timeSkip: TimeSkip,
});

export type PendingAdvance = {
  worldId: string;
  nodeId: string;
  requestId: string;
  action: z.infer<typeof AdvanceRequest>["action"];
  timeSkip: z.infer<typeof TimeSkip>;
};

export function newPending(
  worldId: string,
  nodeId: string,
  action: PendingAdvance["action"],
  timeSkip: PendingAdvance["timeSkip"],
  uuid: () => string = () => crypto.randomUUID(),
): PendingAdvance {
  return { worldId, nodeId, requestId: uuid(), action, timeSkip };
}

export function savePending(store: KeyValueStore, p: PendingAdvance): void {
  writeJson(store, PENDING_KEY, p);
}

/** 世界線と元のターンが一致するものだけ返す */
export function loadPending(store: KeyValueStore, worldId: string, nodeId: string): PendingAdvance | null {
  const p = readJson(store, PENDING_KEY, PendingSchema);
  if (!p || p.worldId !== worldId || p.nodeId !== nodeId) return null;
  return p;
}

/** 保存している一式の requestId が一致するときだけ消す（古い画面の完了や CONFLICT で、別のターンの一式を消さない） */
export function clearPending(store: KeyValueStore, requestId: string): void {
  const p = readJson(store, PENDING_KEY, PendingSchema);
  if (p && p.requestId === requestId) store.remove(PENDING_KEY);
}

export function toAdvanceInput(p: PendingAdvance) {
  return { worldId: p.worldId, nodeId: p.nodeId, body: { requestId: p.requestId, action: p.action, timeSkip: p.timeSkip } };
}
