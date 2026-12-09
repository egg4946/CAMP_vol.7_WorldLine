/**
 * 画面が使う保存の器（localStorage / sessionStorage）。
 * ブラウザ以外（サーバー描画・テスト）ではメモリの器を返す。
 */
import type { z } from "zod";

export type KeyValueStore = {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
};

export function memoryStore(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    get: (key) => map.get(key) ?? null,
    set: (key, value) => void map.set(key, value),
    remove: (key) => void map.delete(key),
  };
}

function wrap(storage: Storage): KeyValueStore {
  return {
    get: (key) => storage.getItem(key),
    set: (key, value) => storage.setItem(key, value),
    remove: (key) => storage.removeItem(key),
  };
}

export function localStore(): KeyValueStore {
  if (typeof window === "undefined") return memoryStore();
  return wrap(window.localStorage);
}

export function sessionStore(): KeyValueStore {
  if (typeof window === "undefined") return memoryStore();
  return wrap(window.sessionStorage);
}

/** JSONを読んでスキーマで検証する。壊れた値・合わない値はキーごと捨てて null を返す */
export function readJson<T>(store: KeyValueStore, key: string, schema: z.ZodType<T>): T | null {
  const raw = store.get(key);
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    store.remove(key);
    return null;
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    store.remove(key);
    return null;
  }
  return parsed.data;
}

export function writeJson(store: KeyValueStore, key: string, value: unknown): void {
  store.set(key, JSON.stringify(value));
}
