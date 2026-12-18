/**
 * AIサービスで処理することへの同意（設計書 5.0）。記録は localStorage の wl.consent に版を書く。
 * 版は送り先（AI_PROVIDER）ごとに違う。送り先か文言が変わったら、前の同意では送らず、同意し直してもらう
 * （設計書 2026-12-19-cloud-llm-design.md の 5。文言を変えたら v の数字を上げる）。
 */
import type { z } from "zod";
import type { EndpointId } from "@/contracts/endpoints";
import type { HealthResponse } from "@/contracts/schemas";
import type { KeyValueStore } from "@/lib/browser-storage";

type AiProvider = z.infer<typeof HealthResponse>["aiProvider"];

export const CONSENT_KEY = "wl.consent";

/** 送り先ごとの同意の版 */
export function consentVersion(provider: AiProvider): string {
  return `consent-v2:${provider}`;
}

/** 本人の入力か人物像をAIに送るAPI。画面からは必ず同意を確かめてから呼ぶ */
export const CONSENT_REQUIRED_ENDPOINTS: readonly EndpointId[] = [
  "createPersona",
  "updatePersona",
  "inferPersonaFacts",
  "createPersonaFact",
  "updatePersonaFact",
  "createWorldSetup",
  "createWorld",
  "advanceWorldNode",
];

/** 今の送り先の版の同意の記録があるときだけ true */
export function hasConsent(store: KeyValueStore, version: string): boolean {
  return store.get(CONSENT_KEY) === version;
}

export function recordConsent(store: KeyValueStore, version: string): void {
  store.set(CONSENT_KEY, version);
}

/** 同意が要るAPIなら、呼ぶたびに確かめてから呼ぶ。断られたら呼ばずに "declined" */
export async function consentedCall<T>(
  endpointId: EndpointId,
  ensure: () => Promise<boolean>,
  call: () => T | Promise<T>,
): Promise<T | "declined"> {
  if (CONSENT_REQUIRED_ENDPOINTS.includes(endpointId) && !(await ensure())) return "declined";
  return call();
}
