/**
 * 画面がAPIを呼ぶ窓口（設計書 7.1）。画面はここの関数だけを使う。
 * APIのグループごとに「本物（callApi / streamApi）／固定データ（開発中だけ）／準備中」を決める。
 */
import type { z } from "zod";
import type { EndpointDefinition } from "@/contracts/endpoint";
import { endpoints, type EndpointId } from "@/contracts/endpoints";
import {
  type AdvanceRequest,
  type Choice as ChoiceSchema,
  type CreatePersonaFactRequest,
  type CreatePersonaRequest,
  type CreateWorldRequest,
  type CreateWorldSetupRequest,
  Persona as PersonaSchema,
  PersonaFact as PersonaFactSchema,
  TurnStreamEvent as TurnStreamEventSchema,
  type UpdatePersonaFactRequest,
  type UpdatePersonaRequest,
  WorldDetail as WorldDetailSchema,
  WorldListResponse,
  WorldNode as WorldNodeSchema,
  type WorldNodeSummary as WorldNodeSummarySchema,
  WorldSetupProposal as WorldSetupProposalSchema,
  type WorldSummary as WorldSummarySchema,
} from "@/contracts/schemas";
import { callApi, streamApi } from "@/lib/api/client";
import { sessionStore, type KeyValueStore } from "@/lib/browser-storage";
import { isForceFake, readFakeSettingsFromUrl, takeFakeError } from "./fake-error";
import * as fakePersona from "./fake/persona";
import { loadOverlay, loadState, saveOverlay, saveState, type FakeState } from "./fake/store";
import { fakeAdvance, fakeErrorOf } from "./fake/turn";
import * as fakeWorld from "./fake/world";
import { decideMode, groupOf, isGroupReady, type ApiGroup, type SourceMode } from "./groups";

export type Persona = z.infer<typeof PersonaSchema>;
export type PersonaFact = z.infer<typeof PersonaFactSchema>;
export type WorldSetupProposal = z.infer<typeof WorldSetupProposalSchema>;
export type WorldDetail = z.infer<typeof WorldDetailSchema>;
export type WorldSummary = z.infer<typeof WorldSummarySchema>;
export type WorldNode = z.infer<typeof WorldNodeSchema>;
export type WorldNodeSummary = z.infer<typeof WorldNodeSummarySchema>;
export type TurnStreamEvent = z.infer<typeof TurnStreamEventSchema>;
export type Choice = z.infer<typeof ChoiceSchema>;
export type { SourceMode } from "./groups";

export class ScreenApiUnavailableError extends Error {
  constructor() {
    super("この機能は準備中です。");
    this.name = "ScreenApiUnavailableError";
  }
}

/** 本物の人物像に、固定データの項目を重ねる（同じ ID は重ねる側を使う） */
export function mergeOverlay(persona: Persona, overlay: PersonaFact[]): Persona {
  return { ...persona, facts: fakePersona.upsertFacts(persona.facts, overlay) };
}

export type ScreenApiDeps = {
  availabilityOf: (e: EndpointDefinition) => "planned" | "available";
  production: boolean;
  session: KeyValueStore;
  real: { callApi: typeof callApi; streamApi: typeof streamApi };
  sleep(ms: number): Promise<void>;
  importFakeSettings(): void;
};

/** 作ってから偽のエラーを投げる（応答を失った状態を再現する）APIとコード */
const CREATE_ENDPOINTS: ReadonlySet<EndpointId> = new Set(["createPersona", "createPersonaFact", "createWorld"]);
const AFTER_CREATE_CODES: ReadonlySet<string> = new Set(["NETWORK_ERROR", "INVALID_RESPONSE", "INTERNAL_ERROR"]);

const WAIT_MS = 300;
const AI_WAIT_MS = 1200;

export function createScreenApi(deps: ScreenApiDeps) {
  const { session, real } = deps;
  const now = () => new Date().toISOString();

  function modeOf(endpointId: EndpointId): SourceMode {
    const groups: ApiGroup[] = ["P", "F", "W", "T"];
    const ready = Object.fromEntries(groups.map((g) => [g, isGroupReady(g, deps.availabilityOf)])) as Record<ApiGroup, boolean>;
    return decideMode({ group: groupOf(endpointId), ready, production: deps.production, forceFake: isForceFake(session) });
  }

  /** リクエストの関数の先頭：URLの偽の設定を取り込んでからモードを決める */
  function begin(endpointId: EndpointId): "real" | "fake" {
    deps.importFakeSettings();
    const mode = modeOf(endpointId);
    if (mode === "unavailable") throw new ScreenApiUnavailableError();
    return mode;
  }

  function withState<T>(run: (state: FakeState) => T): T {
    const state = loadState(session);
    const result = run(state);
    saveState(session, state);
    return result;
  }

  /**
   * 固定データの経路：待ってから、そのAPI向けの偽のエラーを1回分取り出して動かす。
   * 中断された呼び出しは偽のエラーを取り出さない（開発時の Strict Mode で捨てられる読み込みが消費しないように）
   */
  async function fake<T>(endpointId: EndpointId, signal: AbortSignal | undefined, waitMs: number, run: () => T | Promise<T>): Promise<T> {
    await deps.sleep(waitMs);
    signal?.throwIfAborted();
    const code = takeFakeError(session, endpointId);
    const afterCreate = code !== null && CREATE_ENDPOINTS.has(endpointId) && AFTER_CREATE_CODES.has(code);
    if (code !== null && !afterCreate) throw fakeErrorOf(code);
    const result = await run();
    if (afterCreate) throw fakeErrorOf(code);
    return result;
  }

  /** P が本物で F が固定データなら、本物の人物像に固定データの項目を重ねる */
  function overlayIfNeeded(persona: Persona): Persona {
    if (modeOf("inferPersonaFacts") !== "fake") return persona;
    return mergeOverlay(persona, loadOverlay(session, persona.id));
  }

  /**
   * 固定データの W・F が人物像を読む（今の P のモードの経路）。
   * 画面が呼んだのではないので、偽のエラーは取り出さず、URL の取り込みもしない
   */
  async function personaByPMode(signal: AbortSignal | undefined): Promise<Persona> {
    const mode = modeOf("getCurrentPersona");
    if (mode === "unavailable") throw new ScreenApiUnavailableError();
    if (mode === "real") return real.callApi(endpoints.getCurrentPersona, { signal });
    return fakePersona.currentPersona(loadState(session));
  }

  /** 固定データの F：項目を読む元と、変えた項目を保存する先（P が本物なら重ねる側、固定データなら状態） */
  async function factBase(personaId: string, signal: AbortSignal | undefined) {
    const base = await personaByPMode(signal);
    if (base.id !== personaId) throw fakePersona.notFound("人物像が見つかりませんでした。");
    if (modeOf("getCurrentPersona") === "real") {
      return {
        persona: mergeOverlay(base, loadOverlay(session, base.id)),
        commit(changes: PersonaFact[]): Persona {
          const overlay = fakePersona.upsertFacts(loadOverlay(session, base.id), changes);
          saveOverlay(session, base.id, overlay);
          return mergeOverlay(base, overlay);
        },
      };
    }
    return {
      persona: base,
      commit: (changes: PersonaFact[]): Persona => withState((s) => fakePersona.saveFactsToState(s, personaId, changes, now())),
    };
  }

  function findFact(persona: Persona, factId: string): PersonaFact {
    const fact = persona.facts.find((f) => f.id === factId);
    if (!fact) throw fakePersona.notFound("項目が見つかりませんでした。");
    return fact;
  }

  return {
    /** 画面が「準備中」を出すために使う。読み取りだけ（ストレージにも URL にも書かない） */
    apiModeOf(endpointId: EndpointId): SourceMode {
      return modeOf(endpointId);
    },

    async getCurrentPersona(signal?: AbortSignal): Promise<Persona> {
      if (begin("getCurrentPersona") === "real") return overlayIfNeeded(await real.callApi(endpoints.getCurrentPersona, { signal }));
      return fake("getCurrentPersona", signal, WAIT_MS, () => PersonaSchema.parse(fakePersona.currentPersona(loadState(session))));
    },

    async createPersona(body: z.input<typeof CreatePersonaRequest>, signal?: AbortSignal): Promise<Persona> {
      if (begin("createPersona") === "real") return overlayIfNeeded(await real.callApi(endpoints.createPersona, { body, signal }));
      return fake("createPersona", signal, WAIT_MS, () => PersonaSchema.parse(withState((s) => fakePersona.createPersona(s, body, now()))));
    },

    async updatePersona(personaId: string, body: z.input<typeof UpdatePersonaRequest>, signal?: AbortSignal): Promise<Persona> {
      if (begin("updatePersona") === "real") {
        return overlayIfNeeded(await real.callApi(endpoints.updatePersona, { params: { personaId }, body, signal }));
      }
      return fake("updatePersona", signal, WAIT_MS, () =>
        PersonaSchema.parse(withState((s) => fakePersona.updatePersona(s, personaId, body, now()))),
      );
    },

    async inferPersonaFacts(personaId: string, signal?: AbortSignal): Promise<Persona> {
      if (begin("inferPersonaFacts") === "real") return real.callApi(endpoints.inferPersonaFacts, { params: { personaId }, signal });
      return fake("inferPersonaFacts", signal, AI_WAIT_MS, async () => {
        const base = await factBase(personaId, signal);
        const added = withState((s) => fakePersona.inferFacts(s, base.persona));
        return PersonaSchema.parse(base.commit(added));
      });
    },

    async createPersonaFact(personaId: string, body: z.input<typeof CreatePersonaFactRequest>, signal?: AbortSignal): Promise<PersonaFact> {
      if (begin("createPersonaFact") === "real") return real.callApi(endpoints.createPersonaFact, { params: { personaId }, body, signal });
      return fake("createPersonaFact", signal, WAIT_MS, async () => {
        const base = await factBase(personaId, signal);
        const fact = withState((s) => fakePersona.newUserFact(s, body));
        base.commit([fact]);
        return PersonaFactSchema.parse(fact);
      });
    },

    async updatePersonaFact(
      personaId: string,
      factId: string,
      body: z.input<typeof UpdatePersonaFactRequest>,
      signal?: AbortSignal,
    ): Promise<PersonaFact> {
      if (begin("updatePersonaFact") === "real") {
        return real.callApi(endpoints.updatePersonaFact, { params: { personaId, factId }, body, signal });
      }
      return fake("updatePersonaFact", signal, WAIT_MS, async () => {
        const base = await factBase(personaId, signal);
        const updated = fakePersona.applyFactUpdate(findFact(base.persona, factId), body);
        base.commit([updated]);
        return PersonaFactSchema.parse(updated);
      });
    },

    async createWorldSetup(body: z.input<typeof CreateWorldSetupRequest>, signal?: AbortSignal): Promise<WorldSetupProposal> {
      if (begin("createWorldSetup") === "real") return real.callApi(endpoints.createWorldSetup, { body, signal });
      return fake("createWorldSetup", signal, AI_WAIT_MS, async () =>
        WorldSetupProposalSchema.parse(fakeWorld.createWorldSetup(await personaByPMode(signal), body)),
      );
    },

    async createWorld(body: z.input<typeof CreateWorldRequest>, signal?: AbortSignal): Promise<WorldDetail> {
      if (begin("createWorld") === "real") return real.callApi(endpoints.createWorld, { body, signal });
      return fake("createWorld", signal, AI_WAIT_MS, async () => {
        const persona = await personaByPMode(signal);
        const detail = withState((s) => {
          const created = fakeWorld.createWorld(s, persona, body, now());
          // 回答は人物像の項目として保存する（P も固定データのときだけ。本物の人物像には書けない）
          if (s.persona?.id === persona.id) {
            const answers = (body.answers ?? []).map((a) => ({
              ...fakePersona.newUserFact(s, { category: "value", content: `${a.questionText.slice(0, 80)}：${a.answer.slice(0, 100)}` }),
            }));
            fakePersona.saveFactsToState(s, persona.id, answers, now());
          }
          return created;
        });
        return WorldDetailSchema.parse(detail);
      });
    },

    async listWorlds(signal?: AbortSignal): Promise<{ worlds: WorldSummary[] }> {
      if (begin("listWorlds") === "real") return real.callApi(endpoints.listWorlds, { signal });
      return fake("listWorlds", signal, WAIT_MS, () => WorldListResponse.parse(fakeWorld.listWorlds(loadState(session))));
    },

    async getWorld(worldId: string, signal?: AbortSignal): Promise<WorldDetail> {
      if (begin("getWorld") === "real") return real.callApi(endpoints.getWorld, { params: { worldId }, signal });
      return fake("getWorld", signal, WAIT_MS, () => WorldDetailSchema.parse(fakeWorld.worldDetail(loadState(session), worldId)));
    },

    async getWorldNode(worldId: string, nodeId: string, signal?: AbortSignal): Promise<WorldNode> {
      if (begin("getWorldNode") === "real") return real.callApi(endpoints.getWorldNode, { params: { worldId, nodeId }, signal });
      return fake("getWorldNode", signal, WAIT_MS, () => WorldNodeSchema.parse(fakeWorld.findNode(loadState(session), worldId, nodeId)));
    },

    async *advanceWorldNode(
      input: { worldId: string; nodeId: string; body: z.input<typeof AdvanceRequest> },
      signal?: AbortSignal,
    ): AsyncGenerator<TurnStreamEvent> {
      if (begin("advanceWorldNode") === "real") {
        yield* real.streamApi(endpoints.advanceWorldNode, { params: { worldId: input.worldId, nodeId: input.nodeId }, body: input.body, signal });
        return;
      }
      signal?.throwIfAborted();
      const fakeError = takeFakeError(session, "advanceWorldNode");
      for await (const event of fakeAdvance({ session, sleep: deps.sleep, now, signal, fakeError }, input)) {
        yield TurnStreamEventSchema.parse(event);
      }
    },
  };
}

export type ScreenApi = ReturnType<typeof createScreenApi>;

/** ブラウザの sessionStorage（呼ばれたときに取る。サーバー描画中はメモリ） */
const browserSession: KeyValueStore = {
  get: (key) => sessionStore().get(key),
  set: (key, value) => sessionStore().set(key, value),
  remove: (key) => sessionStore().remove(key),
};

const isProduction = process.env.NODE_ENV === "production";

const screenApi = createScreenApi({
  availabilityOf: (e) => e.availability,
  production: isProduction,
  session: browserSession,
  real: { callApi, streamApi },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  importFakeSettings() {
    if (isProduction || typeof window === "undefined") return;
    const current = new URL(window.location.href);
    const cleaned = readFakeSettingsFromUrl(current, sessionStore());
    if (cleaned.toString() !== current.toString()) window.history.replaceState(window.history.state, "", cleaned);
  },
});

export const {
  apiModeOf,
  getCurrentPersona,
  createPersona,
  updatePersona,
  inferPersonaFacts,
  createPersonaFact,
  updatePersonaFact,
  createWorldSetup,
  createWorld,
  listWorlds,
  getWorld,
  getWorldNode,
  advanceWorldNode,
} = screenApi;
