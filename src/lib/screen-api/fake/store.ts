/**
 * 固定データの状態（sessionStorage の wl.fake.state）。ページをまたいでも流れが続く。
 */
import { z } from "zod";
import { Id, Persona, PersonaFact, WorldNode } from "@/contracts/schemas";
import { readJson, writeJson, type KeyValueStore } from "@/lib/browser-storage";

const STATE_KEY = "wl.fake.state";

const FakeWorld = z.object({
  id: Id,
  personaId: Id,
  title: z.string(),
  premise: z.string(),
  rootNodeId: Id,
  createdAt: z.string(),
  updatedAt: z.string(),
});

const FakeRequest = z.object({
  worldId: Id,
  parentId: Id,
  requestId: z.string(),
  /** action と timeSkip を並べたJSON（内容が同じかを比べる） */
  content: z.string(),
  nodeId: Id,
});

const FakeStateSchema = z.object({
  seq: z.number().int().min(0),
  persona: Persona.nullable(),
  worlds: z.array(FakeWorld),
  nodes: z.array(WorldNode),
  requests: z.array(FakeRequest),
});

export type FakeState = z.infer<typeof FakeStateSchema>;
export type FakeWorld = z.infer<typeof FakeWorld>;

export function loadState(store: KeyValueStore): FakeState {
  return readJson(store, STATE_KEY, FakeStateSchema) ?? { seq: 0, persona: null, worlds: [], nodes: [], requests: [] };
}

export function saveState(store: KeyValueStore, state: FakeState): void {
  writeJson(store, STATE_KEY, state);
}

/** fake-<種類>-<連番> */
export function nextId(state: FakeState, kind: string): string {
  state.seq += 1;
  return `fake-${kind}-${state.seq}`;
}

const OverlaySchema = z.array(PersonaFact);
const overlayKey = (personaId: string) => `wl.fake.overlay.${personaId}`;

/** P が本物・F が固定データのときに重ねる項目 */
export function loadOverlay(store: KeyValueStore, personaId: string): z.infer<typeof PersonaFact>[] {
  return readJson(store, overlayKey(personaId), OverlaySchema) ?? [];
}

export function saveOverlay(store: KeyValueStore, personaId: string, facts: z.infer<typeof PersonaFact>[]): void {
  writeJson(store, overlayKey(personaId), facts);
}
