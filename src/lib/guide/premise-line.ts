/**
 * 進み具合の下に出す「もしも」の1行の読み方（設計書 2026-12-09 5.3）。
 * Next.js は離れたページを隠して残し、「戻る」で表示し直しても描き直さないことがある。
 * useSyncExternalStore は表示し直すたびに購読し直すので、購読した時点で知らせて読み直させる。
 */
import type { KeyValueStore } from "@/lib/browser-storage";
import { PREMISE_KEY } from "@/lib/persona-form";

/** 購読した時点で一度知らせる（sessionStorage は同じタブの変更を知らせないので、表示し直すたびに読み直す） */
export function subscribeOnShow(onChange: () => void): () => void {
  onChange();
  return () => {};
}

export function readPremise(store: KeyValueStore): string | null {
  return store.get(PREMISE_KEY);
}
