/**
 * 固定データの人物像（開発中だけ）。状態を受け取って変える純粋な関数。
 */
import type { z } from "zod";
import {
  CreatePersonaFactRequest,
  CreatePersonaRequest,
  type Persona,
  type PersonaFact,
  UpdatePersonaFactRequest,
  UpdatePersonaRequest,
} from "@/contracts/schemas";
import { ApiClientError } from "@/lib/api/client";
import { INFERENCE_CANDIDATES } from "./fixtures";
import { nextId, type FakeState } from "./store";

type PersonaT = z.infer<typeof Persona>;
type FactT = z.infer<typeof PersonaFact>;

export function notFound(message = "見つかりませんでした。"): ApiClientError {
  return new ApiClientError("NOT_FOUND", message, 404);
}

export function createPersona(state: FakeState, input: z.input<typeof CreatePersonaRequest>, now: string): PersonaT {
  const body = CreatePersonaRequest.parse(input);
  const persona: PersonaT = {
    id: nextId(state, "persona"),
    occupation: body.occupation,
    interests: body.interests,
    values: body.values,
    dailyLife: body.dailyLife,
    storyPreference: body.storyPreference,
    people: body.people.map((p) => ({ id: nextId(state, "person"), ...p })),
    facts: [],
    createdAt: now,
    updatedAt: now,
  };
  state.persona = persona;
  return persona;
}

export function currentPersona(state: FakeState): PersonaT {
  if (!state.persona) throw notFound("人物像がまだありません。");
  return state.persona;
}

function ownPersona(state: FakeState, personaId: string): PersonaT {
  const persona = currentPersona(state);
  if (persona.id !== personaId) throw notFound("人物像が見つかりませんでした。");
  return persona;
}

export function updatePersona(state: FakeState, personaId: string, input: z.input<typeof UpdatePersonaRequest>, now: string): PersonaT {
  const persona = ownPersona(state, personaId);
  const { people, ...rest } = UpdatePersonaRequest.parse(input);
  let nextPeople = persona.people;
  if (people !== undefined) {
    nextPeople = people.map(({ id, ...fields }) => {
      if (id !== undefined && !persona.people.some((p) => p.id === id)) {
        throw new ApiClientError("CONFLICT", "登録されていない人が指定されました。", 409);
      }
      return { id: id ?? nextId(state, "person"), ...fields };
    });
  }
  const defined = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  const updated: PersonaT = { ...persona, ...defined, people: nextPeople, updatedAt: now };
  state.persona = updated;
  return updated;
}

/** 推測した項目を4件作る（今ある項目・否定した項目と同じ内容は足さない） */
export function inferFacts(state: FakeState, persona: PersonaT): FactT[] {
  const known = new Set(persona.facts.map((f) => f.content));
  return INFERENCE_CANDIDATES.filter((c) => !known.has(c.content))
    .slice(0, 4)
    .map((c) => ({ id: nextId(state, "fact"), ...c, source: "ai_inference" as const, status: "unconfirmed" as const }));
}

export function newUserFact(state: FakeState, input: z.input<typeof CreatePersonaFactRequest>): FactT {
  const body = CreatePersonaFactRequest.parse(input);
  return { id: nextId(state, "fact"), category: body.category, content: body.content, source: "user", status: "confirmed" };
}

export function applyFactUpdate(fact: FactT, input: z.input<typeof UpdatePersonaFactRequest>): FactT {
  const body = UpdatePersonaFactRequest.parse(input);
  switch (body.action) {
    case "confirm":
      return { ...fact, status: "confirmed" };
    case "reject":
      return { ...fact, status: "rejected" };
    case "edit":
      return { ...fact, content: body.content, source: "user", status: "confirmed" };
  }
}

/** 同じ ID は差し替え、無ければ末尾に足す */
export function upsertFacts(facts: FactT[], changes: FactT[]): FactT[] {
  const result = [...facts];
  for (const change of changes) {
    const index = result.findIndex((f) => f.id === change.id);
    if (index === -1) result.push(change);
    else result[index] = change;
  }
  return result;
}

/** 固定データの人物像の項目を書き換える（P も固定データのとき） */
export function saveFactsToState(state: FakeState, personaId: string, changes: FactT[], now: string): PersonaT {
  const persona = ownPersona(state, personaId);
  const updated = { ...persona, facts: upsertFacts(persona.facts, changes), updatedAt: now };
  state.persona = updated;
  return updated;
}
