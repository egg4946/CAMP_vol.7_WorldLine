/**
 * 初期の世界（createInitialWorld）を生成させるスキーマと、作ったあとの直し（設計書 2026-12-05 5.1）。
 * 選択肢の相手の人物は、AIが同じ出力の中で作るので、実在するIDに絞った生成ができない。
 * そこで、AIが作るIDを枠（npc-1〜npc-5・fact-1〜fact-10）に固定し、作られなかった枠を指す参照はあとで直す。
 */
import { z } from "zod";
import { charactersFromPeople, type InitialWorldDraft } from "./relations";
import {
  ActionApproach,
  ActionKind,
  Character,
  Choice,
  EntityId,
  hasUniqueIds,
  Protagonist,
  WorldFact,
  type ActionIntent,
  type UserPersona,
} from "./schema";

export const INITIAL_CHARACTER_IDS = ["npc-1", "npc-2", "npc-3", "npc-4", "npc-5"] as const;
export const INITIAL_FACT_IDS = ["fact-1", "fact-2", "fact-3", "fact-4", "fact-5", "fact-6", "fact-7", "fact-8", "fact-9", "fact-10"] as const;

/** 初期の世界の出力（契約の InitialWorldOutput が代入できる形） */
export type InitialWorldResult = InitialWorldDraft & { openingNarrative: string; choices: Choice[] };

/** 人に向けた行動（相手がいないと成り立たない） */
const PERSONAL_KINDS = new Set<ActionKind>(["talk", "reveal", "help", "confront"]);

/** 初期の世界を生成させるスキーマ。IDの欄は枠の列挙に絞る（型は InitialWorldOutput と互換） */
export function buildInitialWorldSchema(persona: UserPersona) {
  const characterId = z.enum(INITIAL_CHARACTER_IDS);
  const factId = z.enum(INITIAL_FACT_IDS);
  const targetIds: string[] = [...charactersFromPeople(persona.people).map((c) => c.id), ...INITIAL_CHARACTER_IDS];

  const character = Character.omit({ trust: true, registeredPersonId: true }).extend({
    id: characterId.describe("npc-1 から順に使う"),
    knownFactIds: z.array(factId),
  });
  const intent = z.object({
    kind: ActionKind,
    targetCharacterId: z.enum(targetIds as [string, ...string[]]).nullable().describe("相手の登場人物のID（身近な人か npc-…）。いなければ null"),
    factId: factId.nullable().describe("打ち明けるなどの対象の事実（主人公が知っている事実）。無ければ null"),
    approach: ActionApproach,
    summary: z.string().min(1).max(100),
  });
  const choice = z.object({
    id: EntityId.describe("英数字ID（この中で重複しない）"),
    label: Choice.shape.label,
    kind: Choice.shape.kind,
    intent,
  });

  return z.object({
    protagonist: Protagonist.omit({ stats: true }),
    characters: z.array(character).min(1).max(5),
    facts: z.array(WorldFact.extend({ id: factId.describe("fact-1 から順に使う") })).max(10),
    openingNarrative: z.string().min(1).max(2000),
    choices: z.array(choice).min(2).max(4).refine(hasUniqueIds, { message: "選択肢のIDが重複しています" }),
  });
}

/**
 * 作ったあとの直し（元は変えない）：同じIDの人物・事実の2回目以降を捨て、作られなかった事実への参照を捨て、
 * 選択肢の相手・事実が使えなければ null にする。人に向けた行動で相手も事実も無くなれば、行動の種類を other にする。
 */
export function sanitizeInitialWorld(output: InitialWorldResult, persona: UserPersona): InitialWorldResult {
  const facts = uniqueById(output.facts).map((f) => structuredClone(f));
  const factById = new Map(facts.map((f) => [f.id, f]));
  const characters = uniqueById(output.characters).map((c) => ({
    ...structuredClone(c),
    knownFactIds: c.knownFactIds.filter((id) => factById.has(id)),
  }));
  const targets = new Set([...charactersFromPeople(persona.people).map((c) => c.id), ...characters.map((c) => c.id)]);

  const choices = output.choices.map((choice) => {
    const before = choice.intent;
    const targetCharacterId = before.targetCharacterId !== null && targets.has(before.targetCharacterId) ? before.targetCharacterId : null;
    const fact = before.factId === null ? undefined : factById.get(before.factId);
    const factId = fact?.knownByProtagonist ? fact.id : null;
    const lostAll = targetCharacterId === null && factId === null && (before.targetCharacterId !== null || before.factId !== null);
    const kind = lostAll && PERSONAL_KINDS.has(before.kind) ? "other" : before.kind;
    const intent: ActionIntent = { ...before, kind, targetCharacterId, factId };
    return { ...structuredClone(choice), intent };
  });

  return { ...structuredClone(output), characters, facts, choices };
}

function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}
