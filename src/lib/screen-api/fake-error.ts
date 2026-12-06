/**
 * 固定データでわざと起こすエラー（開発中だけ）。対象のAPIを指定して保存し、そのAPIだけが取り出す。
 * 例：?fake-error=AI_BUSY&fake-error-endpoint=createWorldSetup&fake-error-count=2
 */
import { z } from "zod";
import { endpoints, type EndpointId } from "@/contracts/endpoints";
import { ErrorCode } from "@/contracts/errors";
import type { ApiClientErrorCode } from "@/lib/api/client";
import { readJson, writeJson, type KeyValueStore } from "@/lib/browser-storage";

/** DONE_LOST：advanceWorldNode だけ。ターンを保存し、done の手前まで流してから STREAM_INTERRUPTED にする */
export type FakeErrorCode = ApiClientErrorCode | "DONE_LOST";

export type FakeErrorRule = { code: FakeErrorCode; endpointId: EndpointId; remaining: number };

const ERRORS_KEY = "wl.fake.errors";
const FORCE_KEY = "wl.fake.forceFake";

const CLIENT_CODES = ["INVALID_REQUEST", "INVALID_RESPONSE", "NETWORK_ERROR", "STREAM_INTERRUPTED", "DONE_LOST"] as const;
const FakeErrorCodeSchema = z.union([ErrorCode, z.enum(CLIENT_CODES)]);
const ENDPOINT_IDS = (Object.keys(endpoints) as EndpointId[]).filter((id) => id !== "getHealth");
const EndpointIdSchema = z.enum(ENDPOINT_IDS as [EndpointId, ...EndpointId[]]);

const RulesSchema = z.array(
  z.object({ code: FakeErrorCodeSchema, endpointId: EndpointIdSchema, remaining: z.number().int().positive() }),
);

const QUERY_KEYS = ["fake-error", "fake-error-endpoint", "fake-error-count", "fake-api"] as const;

function readRules(store: KeyValueStore): FakeErrorRule[] {
  return readJson(store, ERRORS_KEY, RulesSchema) ?? [];
}

function writeRules(store: KeyValueStore, rules: FakeErrorRule[]): void {
  if (rules.length === 0) store.remove(ERRORS_KEY);
  else writeJson(store, ERRORS_KEY, rules);
}

/** URLの偽の設定を保存し、それらのクエリを取り除いた URL を返す（画面は history.replaceState する） */
export function readFakeSettingsFromUrl(url: URL, store: KeyValueStore): URL {
  const params = url.searchParams;
  const code = FakeErrorCodeSchema.safeParse(params.get("fake-error"));
  const endpointId = EndpointIdSchema.safeParse(params.get("fake-error-endpoint"));
  if (code.success && endpointId.success) {
    const count = Number.parseInt(params.get("fake-error-count") ?? "1", 10);
    const remaining = Number.isInteger(count) && count > 0 ? count : 1;
    writeRules(store, [...readRules(store), { code: code.data, endpointId: endpointId.data, remaining }]);
  }

  const fakeApi = params.get("fake-api");
  if (fakeApi === "all") store.set(FORCE_KEY, "1");
  if (fakeApi === "off") store.remove(FORCE_KEY);

  const cleaned = new URL(url.toString());
  for (const key of QUERY_KEYS) cleaned.searchParams.delete(key);
  return cleaned;
}

/** その endpointId 向けの規則を1回分だけ取り出す */
export function takeFakeError(store: KeyValueStore, endpointId: EndpointId): FakeErrorCode | null {
  const rules = readRules(store);
  const index = rules.findIndex((r) => r.endpointId === endpointId);
  if (index === -1) return null;
  const rule = rules[index];
  const rest = rule.remaining > 1 ? rules.with(index, { ...rule, remaining: rule.remaining - 1 }) : rules.toSpliced(index, 1);
  writeRules(store, rest);
  return rule.code;
}

export function isForceFake(store: KeyValueStore): boolean {
  return store.get(FORCE_KEY) === "1";
}
