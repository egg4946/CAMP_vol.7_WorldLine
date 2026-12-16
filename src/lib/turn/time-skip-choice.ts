/**
 * 進める時間の選択（数時間・1日・1週間…）を、同じ世界線の次のターンへ引き継ぐ。
 * sessionStorage の wl.timeSkip に、最後に選んだ世界線と値を1つだけ置く（別の世界線では初期値に戻す）。
 */
import { z } from "zod";
import { TimeSkip } from "@/lib/engine/schema";
import { readJson, writeJson, type KeyValueStore } from "@/lib/browser-storage";

const KEY = "wl.timeSkip";
const Saved = z.object({ worldId: z.string(), timeSkip: TimeSkip });

/** 設計書 2026-12-06 の初期値 */
const DEFAULT: TimeSkip = "day";

export function loadTimeSkip(store: KeyValueStore, worldId: string): TimeSkip {
  const saved = readJson(store, KEY, Saved);
  return saved && saved.worldId === worldId ? saved.timeSkip : DEFAULT;
}

export function saveTimeSkip(store: KeyValueStore, worldId: string, timeSkip: TimeSkip): void {
  writeJson(store, KEY, { worldId, timeSkip });
}
