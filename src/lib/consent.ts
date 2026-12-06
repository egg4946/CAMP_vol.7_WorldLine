/**
 * 外部のAIサービスで処理することへの同意（設計書 5.0）。記録は localStorage の wl.consent に版を書く。
 */
import type { EndpointId } from "@/contracts/endpoints";
import type { KeyValueStore } from "@/lib/browser-storage";

export const CONSENT_KEY = "wl.consent";
export const CONSENT_VERSION = "consent-v1";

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

/** 今の版の同意の記録があるときだけ true */
export function hasConsent(store: KeyValueStore): boolean {
  return store.get(CONSENT_KEY) === CONSENT_VERSION;
}

export function recordConsent(store: KeyValueStore): void {
  store.set(CONSENT_KEY, CONSENT_VERSION);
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
