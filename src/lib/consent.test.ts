import { describe, expect, it, vi } from "vitest";
import { endpoints, type EndpointId } from "@/contracts/endpoints";
import { memoryStore } from "@/lib/browser-storage";
import { CONSENT_KEY, CONSENT_REQUIRED_ENDPOINTS, consentVersion, consentedCall, hasConsent, recordConsent } from "./consent";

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

  it("2回呼べば ensure も2回呼ぶ（送り直しのたびに確かめる）", async () => {
    const ensure = vi.fn(async () => true);
    await consentedCall("advanceWorldNode", ensure, () => 1);
    await consentedCall("advanceWorldNode", ensure, () => 2);
    expect(ensure).toHaveBeenCalledTimes(2);
  });
});
