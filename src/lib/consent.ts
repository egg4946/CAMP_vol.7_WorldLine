/**
 * AIサービスで処理することへの同意（設計書 5.0）。記録は localStorage の wl.consent に版を書く。
 * 版は送り先（AI_PROVIDER）ごとに違う。送り先か文言が変わったら、前の同意では送らず、同意し直してもらう
 * （設計書 2026-12-19-cloud-llm-design.md の 5。文言を変えたら v の数字を上げる）。
 */
import type { z } from "zod";
import type { EndpointDefinition } from "@/contracts/endpoint";
import { endpoints, type EndpointId } from "@/contracts/endpoints";
import type { HealthResponse } from "@/contracts/schemas";
import type { KeyValueStore } from "@/lib/browser-storage";
import { consentText } from "@/lib/copy";
import { ConsentCheckError } from "@/lib/errors/consent-check";

export type AiProvider = z.infer<typeof HealthResponse>["aiProvider"];

export const CONSENT_KEY = "wl.consent";

/** 送り先ごとの同意の版 */
export function consentVersion(provider: AiProvider): string {
  return `consent-v2:${provider}`;
}

/**
 * 本人の入力か人物像をAIに送るAPI（契約の consent: "required"）。画面からは必ず同意を確かめてから呼ぶ。
 * 送るときは、同意した版をヘッダー（CONSENT_HEADER）に付ける。サーバーが今の送り先の版と照らし合わせる
 */
export const CONSENT_REQUIRED_ENDPOINTS: readonly EndpointId[] = (Object.values(endpoints) as EndpointDefinition[])
  .filter((e) => e.consent === "required")
  .map((e) => e.id as EndpointId);

/** 今の送り先の版の同意の記録があるときだけ true */
export function hasConsent(store: KeyValueStore, version: string): boolean {
  return store.get(CONSENT_KEY) === version;
}

/** 記録している同意の版（リクエストのヘッダーに付ける）。無ければ null */
export function recordedConsent(store: KeyValueStore): string | null {
  return store.get(CONSENT_KEY);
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
  if (CONSENT_REQUIRED_ENDPOINTS.includes(endpointId)) {
    let agreed: boolean;
    try {
      agreed = await ensure();
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      // 送り先の問い合わせの失敗は、本来のリクエストを送る前の失敗（結果不明として扱わせない）
      throw new ConsentCheckError(error);
    }
    if (!agreed) return "declined";
  }
  return call();
}

/**
 * 同意の確かめ方。送り先は、送る直前に毎回サーバー（getHealth の aiProvider）に聞く。
 * 画面の事前レンダリングの時点の AI_PROVIDER や、開いたままのタブが覚えている送り先は使わない
 * （ビルドのあとやタブを開いたあとに送り先が変わっても、今の送り先の文言で同意し直してもらうため）。
 * 送り先を確かめられなければ、同意を求めずに失敗を返す（送らない）。
 */
export function createConsentGate(deps: {
  store: KeyValueStore;
  fetchProvider: () => Promise<AiProvider>;
  /** 文言を見せて同意を求める。同意したら true */
  ask: (text: string) => Promise<boolean>;
}) {
  let lastVersion: string | null = null;
  return {
    async ensure(): Promise<boolean> {
      const provider = await deps.fetchProvider();
      const version = consentVersion(provider);
      lastVersion = version;
      if (hasConsent(deps.store, version)) return true;
      const agreed = await deps.ask(consentText(provider));
      if (agreed) recordConsent(deps.store, version);
      return agreed;
    },
    /** 最後に確かめた送り先の版に同意済みか（自動の送り直しの直前に読み直す）。まだ確かめていなければ false */
    hasCurrent(): boolean {
      return lastVersion !== null && hasConsent(deps.store, lastVersion);
    },
  };
}
