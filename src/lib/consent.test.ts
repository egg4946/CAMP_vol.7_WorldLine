import { describe, expect, it, vi } from "vitest";
import { endpoints, type EndpointId } from "@/contracts/endpoints";
import { memoryStore } from "@/lib/browser-storage";
import { CONSENT_KEY, CONSENT_REQUIRED_ENDPOINTS, consentedCall, hasConsent, recordConsent } from "./consent";

describe("hasConsent", () => {
  it("記録が無い・古い版・壊れた値なら false、recordConsent のあと true", () => {
    const store = memoryStore();
    expect(hasConsent(store)).toBe(false);
    store.set(CONSENT_KEY, "consent-v0");
    expect(hasConsent(store)).toBe(false);
    store.set(CONSENT_KEY, "{broken");
    expect(hasConsent(store)).toBe(false);
    recordConsent(store);
    expect(hasConsent(store)).toBe(true);
    expect(store.get(CONSENT_KEY)).toBe("consent-v1");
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
