import { z } from "zod";
import { EntityId, EventCategory, type UserPersona, type WorldState } from "./schema";

/**
 * 現在の世界状態に合わせて、LLMの出力スキーマを毎ターン組み立てる。
 * ID欄を「実在するIDの列挙（enum）」に絞ることで、スキーマを強制する生成（Groqのstrict・LM Studioの文法制約）により
 * 存在しない人物・事実・伏線を参照する出力そのものを生成させない。
 * （型としては SimulationOutput と互換。最終的な整合性は validateCandidate でも再検査する）
 */
export function buildSimulationOutputSchema(state: WorldState, persona: UserPersona, maxCandidates = 6) {
  const characterId = idOf(state.characters.map((c) => c.id));
  const eventId = idOf(state.eventHistory.map((e) => e.id));
  const factId = idOf(state.facts.map((f) => f.id));
  const openThreadId = idOf(state.threads.filter((t) => !t.resolved).map((t) => t.id));
  const personaFactId = idOf(persona.facts.filter((f) => f.status !== "rejected").map((f) => f.id));

  const effects: z.ZodObject[] = [
    z.object({
      type: z.literal("add_fact").describe("新しい事実を世界に追加する（秘密・発見など）"),
      fact: z.object({ id: EntityId.describe("新しい英数字ID"), content: z.string() }),
      knownByProtagonist: z.boolean(),
      characterIds: listOf(characterId),
    }),
    z.object({ type: z.literal("add_goal"), goal: z.string() }),
    z.object({ type: z.literal("open_thread"), thread: z.object({ id: EntityId.describe("新しい英数字ID"), description: z.string() }) }),
  ];
  if (factId && characterId) {
    effects.push(
      z.object({
        type: z.literal("reveal_fact").describe("既存の事実を登場人物に知らせる"),
        factId,
        characterIds: z.array(characterId),
      }),
    );
  }
  if (characterId) {
    effects.push(
      z.object({ type: z.literal("add_memory"), characterId, memory: z.string() }),
      z.object({ type: z.literal("relationship_change"), characterId, change: z.string() }),
    );
  }
  if (openThreadId) effects.push(z.object({ type: z.literal("resolve_thread"), threadId: openThreadId }));
  if (state.protagonist.money !== null) effects.push(z.object({ type: z.literal("change_money"), delta: z.number() }));
  if (state.protagonist.currentGoals.length > 0) {
    effects.push(z.object({ type: z.literal("remove_goal"), goal: z.enum(state.protagonist.currentGoals as [string, ...string[]]) }));
  }

  const requiredKnowledge =
    characterId && factId ? z.array(z.object({ characterId, factId })) : z.array(z.never()).max(0);

  const candidate = z.object({
    id: EntityId.describe("新しい英数字ID"),
    title: z.string(),
    description: z.string(),
    category: EventCategory,
    causeEventIds: listOf(eventId),
    relatedPersonaFactIds: listOf(personaFactId),
    involvedCharacterIds: listOf(characterId),
    requiredKnowledge,
    effects: z.array(z.discriminatedUnion("type", effects as [z.ZodObject, ...z.ZodObject[]])),
    requiresPlayerDecision: z.boolean(),
    decisionQuestion: z.string().min(1).max(200).nullable().describe("決断が必要な候補だけ、ひとことの問い。それ以外は null"),
  });

  return z.object({ candidates: z.array(candidate).min(1).max(maxCandidates) });
}

function idOf(ids: string[]) {
  return ids.length > 0 ? z.enum(ids as [string, ...string[]]) : null;
}

function listOf(id: z.ZodEnum | null) {
  return id ? z.array(id) : z.array(z.never()).max(0);
}
