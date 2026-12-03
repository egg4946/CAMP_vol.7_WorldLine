import type { EventCandidate, WorldState } from "./schema";

/**
 * 検証済みのイベントを世界状態に適用し、新しい状態を返す（元の状態は変更しない）。
 * 状態の変更は WorldEffect で許可されたものだけ。
 */
export function applyEvent(state: WorldState, event: EventCandidate, at: string): WorldState {
  const next = structuredClone(state);
  const turn = state.turn + 1;
  const characterById = new Map(next.characters.map((c) => [c.id, c]));

  for (const effect of event.effects) {
    switch (effect.type) {
      case "reveal_fact": {
        for (const id of effect.characterIds) {
          const c = characterById.get(id);
          if (c && !c.knownFactIds.includes(effect.factId)) c.knownFactIds.push(effect.factId);
        }
        break;
      }
      case "add_fact": {
        next.facts.push({
          id: effect.fact.id,
          content: effect.fact.content,
          knownByProtagonist: effect.knownByProtagonist,
        });
        for (const id of effect.characterIds) characterById.get(id)?.knownFactIds.push(effect.fact.id);
        break;
      }
      case "change_money":
        if (next.protagonist.money !== null) next.protagonist.money += effect.delta;
        break;
      case "add_goal":
        if (!next.protagonist.currentGoals.includes(effect.goal)) next.protagonist.currentGoals.push(effect.goal);
        break;
      case "remove_goal":
        next.protagonist.currentGoals = next.protagonist.currentGoals.filter((g) => g !== effect.goal);
        break;
      case "add_memory":
        characterById.get(effect.characterId)?.memories.push(effect.memory);
        break;
      case "relationship_change":
        characterById.get(effect.characterId)?.relationship.recentChanges.push(effect.change);
        break;
      case "open_thread":
        next.threads.push({ ...effect.thread, originEventId: event.id, resolved: false });
        break;
      case "resolve_thread": {
        const thread = next.threads.find((t) => t.id === effect.threadId);
        if (thread) thread.resolved = true;
        break;
      }
    }
  }

  next.eventHistory.push({
    id: event.id,
    turn,
    at,
    title: event.title,
    summary: event.description,
    category: event.category,
    causeEventIds: event.causeEventIds,
    // 世界の出来事の記録。行動の記録（成否を持つ）は別の関数で作る
    outcome: null,
  });
  next.turn = turn;
  next.currentDate = at;
  return next;
}
