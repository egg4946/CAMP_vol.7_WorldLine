/** 窓口のテスト用の組み立て（テストからだけ使う） */
import { vi } from "vitest";
import type { EndpointDefinition } from "@/contracts/endpoint";
import type { EndpointId } from "@/contracts/endpoints";
import type { callApi, streamApi } from "@/lib/api/client";
import { memoryStore, type KeyValueStore } from "@/lib/browser-storage";
import { readFakeSettingsFromUrl } from "./fake-error";
import { createScreenApi } from "./index";

export const P_IDS: EndpointId[] = ["createPersona", "getCurrentPersona", "updatePersona"];
export const F_IDS: EndpointId[] = ["inferPersonaFacts", "createPersonaFact", "updatePersonaFact"];
export const W_IDS: EndpointId[] = ["createWorldSetup", "createWorld", "listWorlds", "getWorld", "getWorldNode"];

export const PROFILE = {
  occupation: "大学生",
  interests: ["ゲーム"],
  values: ["自由"],
  dailyLife: "授業と課題",
  people: [{ nickname: "タク", relation: "friend" as const, note: "お調子者" }],
};

export function setupApi(
  options: {
    available?: EndpointId[];
    production?: boolean;
    callApi?: (endpoint: EndpointDefinition, options: unknown) => Promise<unknown>;
    streamApi?: (endpoint: EndpointDefinition, options: unknown) => AsyncGenerator<unknown>;
  } = {},
) {
  const session: KeyValueStore = memoryStore();
  const available = options.available ?? [];
  const importFakeSettings = vi.fn();
  const realCall = vi.fn(options.callApi ?? (async () => {
    throw new Error("本物の callApi は呼ばれない想定");
  }));
  const realStream = vi.fn(
    options.streamApi ??
      async function* () {
        throw new Error("本物の streamApi は呼ばれない想定");
      },
  );
  const api = createScreenApi({
    availabilityOf: (e) => (available.includes(e.id as EndpointId) ? "available" : "planned"),
    production: options.production ?? false,
    session,
    real: { callApi: realCall as unknown as typeof callApi, streamApi: realStream as unknown as typeof streamApi },
    sleep: async () => {},
    importFakeSettings,
  });
  const fakeError = (query: string) => readFakeSettingsFromUrl(new URL(`http://127.0.0.1:3000/${query}`), session);
  return { api, session, importFakeSettings, realCall, realStream, fakeError };
}

export async function collect<T>(gen: AsyncGenerator<T>): Promise<{ events: T[]; error: unknown }> {
  const events: T[] = [];
  try {
    for await (const e of gen) events.push(e);
    return { events, error: null };
  } catch (error) {
    return { events, error };
  }
}
