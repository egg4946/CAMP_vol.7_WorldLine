import { z } from "zod";
import { EntityId, EventCategory, Stat, type UserPersona, type WorldState } from "./schema";
import type { WorldEventSeed } from "./world-events";

/**
 * 現在の世界状態に合わせて、LLMの出力スキーマを毎ターン組み立てる。
 * ID欄を「実在するIDの列挙（enum）」に絞ることで、スキーマを強制する生成（Groqのstrict・LM Studioの文法制約）により
 * 存在しない人物・事実・伏線を参照する出力そのものを生成させない。
 * （型としては SimulationOutput と互換。最終的な整合性は validateCandidate でも再検査する）
 *
 * seed（世界の出来事のタネ）があれば：カテゴリはタネのカテゴリだけ、関わる人物・知識の条件・効果の対象の人物はタネの人物だけ、
 * resolve_thread はタネの伏線だけ、候補は1〜maxCandidates（既定2）件（設計書 6.7）。seed が無ければ最大6件。
 */
export function buildSimulationOutputSchema(
  state: WorldState,
  persona: UserPersona,
  options: { seed?: WorldEventSeed; maxCandidates?: number } = {},
) {
  const { seed } = options;
  const maxCandidates = options.maxCandidates ?? (seed ? 2 : 6);
  const characterIds = state.characters.map((c) => c.id).filter((id) => !seed || seed.characterIds.includes(id));
  const openThreadIds = state.threads.filter((t) => !t.resolved && (!seed || t.id === seed.threadId)).map((t) => t.id);

  const characterId = idOf(characterIds);
  // 原因に使える出来事は、直近のものとタネの原因だけ（履歴は毎ターン増えるので、全部を列挙するとスキーマ＝入力トークンが増え続ける）
  const historyIds = new Set(state.eventHistory.map((e) => e.id));
  const causeIds = [
    ...new Set([
      ...state.eventHistory.slice(-RECENT_CAUSE_EVENTS).map((e) => e.id),
      ...(seed?.causeEventIds ?? []).filter((id) => historyIds.has(id)),
    ]),
  ];
  const eventId = idOf(causeIds);
  const factId = idOf(state.facts.map((f) => f.id));
  const openThreadId = idOf(openThreadIds);
  const personaFactId = idOf(persona.facts.filter((f) => f.status !== "rejected").map((f) => f.id));

  const effects: z.ZodObject[] = [
    z.object({
      type: z.literal("add_fact").describe("新しい事実を世界に追加する（秘密・発見など）"),
      fact: z.object({ id: EntityId.describe("新しい英数字ID"), content: z.string() }),
      knownByProtagonist: z.boolean(),
      characterIds: listOf(characterId),
    }),
    z.object({ type: z.literal("open_thread"), thread: z.object({ id: EntityId.describe("新しい英数字ID"), description: z.string() }) }),
    z.object({
      type: z.literal("change_stat").describe("主人公の数値を変える（-15〜15。プログラムが上限と丸めをかける）"),
      stat: Stat,
      delta: z.number(),
    }),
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
      z.object({ type: z.literal("change_trust").describe("登場人物の主人公への信頼を変える（-15〜15）"), characterId, delta: z.number() }),
    );
  }
  if (characterId && characterIds.length >= 2) {
    effects.push(
      z.object({
        type: z.literal("change_bond").describe("登場人物2人の親しさを変える（-15〜15）"),
        // tuple は strict のJSON Schemaで使えない記述（prefixItems）になるので、2件の配列にする（型は WorldEffect と互換）
        characterIds: z.array(characterId).min(2).max(2),
        delta: z.number(),
      }),
    );
  }
  if (openThreadId) effects.push(z.object({ type: z.literal("resolve_thread"), threadId: openThreadId }));
  if (state.protagonist.money !== null) effects.push(z.object({ type: z.literal("change_money"), delta: z.number() }));
  // 主人公のいないタネでは、主人公の目標を変えさせない（主人公が知らないことが、目標から画面と選択肢に漏れるため）
  if (!seed?.withoutProtagonist) {
    effects.push(z.object({ type: z.literal("add_goal"), goal: z.string() }));
    if (state.protagonist.currentGoals.length > 0) {
      effects.push(z.object({ type: z.literal("remove_goal"), goal: z.enum(state.protagonist.currentGoals as [string, ...string[]]) }));
    }
  }

  const requiredKnowledge =
    characterId && factId ? z.array(z.object({ characterId, factId })) : z.array(z.never()).max(0);

  const candidate = z.object({
    id: EntityId.describe("新しい英数字ID（action- で始めない）"),
    title: z.string(),
    description: z.string(),
    category: seed ? z.enum([seed.category]) : EventCategory,
    causeEventIds: listOf(eventId),
    relatedPersonaFactIds: listOf(personaFactId),
    involvedCharacterIds: listOf(characterId),
    requiredKnowledge,
    effects: z.array(z.discriminatedUnion("type", effects as [z.ZodObject, ...z.ZodObject[]])),
    // 主人公のいないタネでは、主人公に決断を求めない（その場面で時間を止めない）
    requiresPlayerDecision: seed?.withoutProtagonist ? z.literal(false) : z.boolean(),
    decisionQuestion: seed?.withoutProtagonist
      ? z.null()
      : z.string().min(1).max(200).nullable().describe("決断が必要な候補だけ、ひとことの問い。それ以外は null"),
  });

  return z.object({ candidates: z.array(candidate).min(1).max(maxCandidates) });
}

/** 原因に使える直近の出来事の数（プロンプトの recentEvents より少し多め） */
const RECENT_CAUSE_EVENTS = 8;

function idOf(ids: string[]) {
  return ids.length > 0 ? z.enum(ids as [string, ...string[]]) : null;
}

function listOf(id: z.ZodEnum | null) {
  return id ? z.array(id) : z.array(z.never()).max(0);
}
