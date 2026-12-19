import { describe, expect, it, vi } from "vitest";
import { endpoints, type EndpointId } from "@/contracts/endpoints";
import { ApiClientError } from "@/lib/api/client";
import { memoryStore } from "@/lib/browser-storage";
import { ConsentCheckError } from "@/lib/errors/consent-check";
import { consentText } from "@/lib/copy";
import { CONSENT_KEY, CONSENT_REQUIRED_ENDPOINTS, consentVersion, consentedCall, createConsentGate, hasConsent, recordConsent } from "./consent";

describe("hasConsent", () => {
  const gemini = consentVersion("gemini");

  it("記録が無い・古い版・壊れた値なら false、recordConsent のあと true", () => {
    const store = memoryStore();
    expect(hasConsent(store, gemini)).toBe(false);
    store.set(CONSENT_KEY, "consent-v0");
    expect(hasConsent(store, gemini)).toBe(false);
    store.set(CONSENT_KEY, "{broken");
    expect(hasConsent(store, gemini)).toBe(false);
    recordConsent(store, gemini);
    expect(hasConsent(store, gemini)).toBe(true);
    expect(store.get(CONSENT_KEY)).toBe("consent-v2:gemini");
  });

  it("前の版（consent-v1：Groqの文言）に同意していても、同意し直すまで送らない", () => {
    const store = memoryStore();
    store.set(CONSENT_KEY, "consent-v1");
    expect(hasConsent(store, gemini)).toBe(false);
    expect(hasConsent(store, consentVersion("groq"))).toBe(false);
  });

  it("別の送り先に同意した記録では、同意済みにならない", () => {
    const store = memoryStore();
    recordConsent(store, consentVersion("groq"));
    expect(hasConsent(store, consentVersion("openai"))).toBe(false);
    expect(hasConsent(store, consentVersion("groq"))).toBe(true);
  });
});

describe("CONSENT_REQUIRED_ENDPOINTS", () => {
  it("契約のうち、本人の入力か人物像を送る8つと一致する", () => {
    expect([...CONSENT_REQUIRED_ENDPOINTS].sort()).toEqual(
      [
        "createPersona",
        "updatePersona",
        "inferPersonaFacts",
        "createPersonaFact",
        "updatePersonaFact",
        "createWorldSetup",
        "createWorld",
        "advanceWorldNode",
      ].sort(),
    );
    const notRequired: EndpointId[] = ["getHealth", "getCurrentPersona", "listWorlds", "getWorld", "getWorldNode"];
    const all = Object.keys(endpoints) as EndpointId[];
    expect(all.filter((id) => !CONSENT_REQUIRED_ENDPOINTS.includes(id)).sort()).toEqual(notRequired.sort());
  });
});

describe("consentedCall", () => {
  it("同意が無ければ call を呼ばず declined", async () => {
    const call = vi.fn(() => "sent");
    await expect(consentedCall("createWorld", async () => false, call)).resolves.toBe("declined");
    expect(call).not.toHaveBeenCalled();
  });

  it("同意があれば call の結果を返す", async () => {
    await expect(consentedCall("createWorld", async () => true, async () => 42)).resolves.toBe(42);
  });

  it("対象外のAPIは ensure を呼ばない", async () => {
    const ensure = vi.fn(async () => false);
    await expect(consentedCall("getWorld", ensure, () => "ok")).resolves.toBe("ok");
    expect(ensure).not.toHaveBeenCalled();
  });

  it("同意の確かめ（送り先の問い合わせ）が失敗したら call を呼ばず、送る前の失敗（ConsentCheckError）として投げる", async () => {
    const call = vi.fn(() => "sent");
    const cause = new ApiClientError("NETWORK_ERROR", "x", null);
    const thrown = await consentedCall("createWorld", async () => Promise.reject(cause), call).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(ConsentCheckError);
    expect((thrown as ConsentCheckError).reason).toBe(cause);
    expect(call).not.toHaveBeenCalled();
  });

  it("2回呼べば ensure も2回呼ぶ（送り直しのたびに確かめる）", async () => {
    const ensure = vi.fn(async () => true);
    await consentedCall("advanceWorldNode", ensure, () => 1);
    await consentedCall("advanceWorldNode", ensure, () => 2);
    expect(ensure).toHaveBeenCalledTimes(2);
  });
});

describe("createConsentGate（送り先を送る直前に確かめる）", () => {
  const gate = (store = memoryStore(), providers: Array<"gemini" | "openai"> = ["gemini"], answer = true) => {
    const fetchProvider = vi.fn(async () => providers.shift() ?? "gemini");
    const ask = vi.fn(async () => answer);
    return { store, fetchProvider, ask, gate: createConsentGate({ store, fetchProvider, ask }) };
  };

  it("毎回、今の送り先をサーバーに聞き、その送り先の文言で同意を求めて記録する", async () => {
    const { gate: g, store, ask, fetchProvider } = gate();
    expect(await g.ensure()).toBe(true);
    expect(ask).toHaveBeenCalledWith(consentText("gemini"));
    expect(hasConsent(store, consentVersion("gemini"))).toBe(true);
    expect(await g.ensure()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(fetchProvider).toHaveBeenCalledTimes(2);
  });

  it("開いたままのタブでも、サーバーの送り先が変わっていれば同意し直してもらう", async () => {
    const { gate: g, ask } = gate(memoryStore(), ["gemini", "openai"]);
    await g.ensure();
    await g.ensure();
    expect(ask).toHaveBeenLastCalledWith(consentText("openai"));
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("断られたら記録せず false。hasCurrent も false", async () => {
    const { gate: g, store } = gate(memoryStore(), ["gemini"], false);
    expect(await g.ensure()).toBe(false);
    expect(store.get(CONSENT_KEY)).toBeNull();
    expect(g.hasCurrent()).toBe(false);
  });

  it("hasCurrent は最後に確かめた送り先の版で判定し、まだ確かめていなければ false", async () => {
    const { gate: g } = gate();
    expect(g.hasCurrent()).toBe(false);
    await g.ensure();
    expect(g.hasCurrent()).toBe(true);
  });

  it("送り先を確かめられなければ、同意を求めずに失敗を返す（送らない）", async () => {
    const store = memoryStore();
    const ask = vi.fn(async () => true);
    const g = createConsentGate({ store, fetchProvider: async () => Promise.reject(new Error("offline")), ask });
    await expect(g.ensure()).rejects.toThrow("offline");
    expect(ask).not.toHaveBeenCalled();
  });
});
