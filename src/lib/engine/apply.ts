import { MAX_EFFECT_DELTA, type Bond, type Character, type EventCandidate, type EventRecord, type Stat, type WorldEffect, type WorldState } from "./schema";

/** 組が無いときの親しさ（WorldState.bonds の説明と同じ） */
export const DEFAULT_CLOSENESS = 40;

/** 0〜100の整数に丸める */
export function clampScore(value: number): number {
  return Math.min(100, Math.max(0, Math.round(value)));
}

function clampDelta(delta: number): number {
  return Math.min(MAX_EFFECT_DELTA, Math.max(-MAX_EFFECT_DELTA, delta));
}

/** 親しさの組のID（辞書順で小さい方が先） */
export function bondKey(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

/**
 * 効果を順に適用し、新しい状態を返す（元の状態は変更しない）。ターン・日付・履歴は変えない。
 * 数値は0〜100の整数に丸め、1つの効果で動く量も、この呼び出しの中で同じ対象が実際に動く量（開始値からの差）も ±MAX_EFFECT_DELTA に収める。
 * originEventId は、開いた伏線の起点になる出来事のID。
 */
export function applyEffects(state: WorldState, effects: WorldEffect[], originEventId: string): WorldState {
  const next = structuredClone(state);
  const characterById = new Map(next.characters.map((c) => [c.id, c]));
  // 対象ごとの、この呼び出しを始めたときの値。実際の変化（丸め・上下限のあと）を、開始値から ±MAX_EFFECT_DELTA に収める
  const startValues = new Map<Stat | Character | Bond, number>();
  const shift = (key: Stat | Character | Bond, current: number, delta: number): number => {
    const initial = startValues.get(key);
    if (initial === undefined) startValues.set(key, current);
    const start = initial ?? current;
    const moved = current + clampDelta(delta);
    return clampScore(Math.min(start + MAX_EFFECT_DELTA, Math.max(start - MAX_EFFECT_DELTA, moved)));
  };

  for (const effect of effects) {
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
        next.threads.push({ ...effect.thread, originEventId, resolved: false });
        break;
      case "resolve_thread": {
        const thread = next.threads.find((t) => t.id === effect.threadId);
        if (thread) thread.resolved = true;
        break;
      }
      case "change_stat": {
        const stats = next.protagonist.stats;
        stats[effect.stat] = shift(effect.stat, stats[effect.stat], effect.delta);
        break;
      }
      case "change_trust": {
        const c = characterById.get(effect.characterId);
        if (c) c.trust = shift(c, c.trust, effect.delta);
        break;
      }
      case "change_bond": {
        const [a, b] = bondKey(effect.characterIds[0], effect.characterIds[1]);
        if (a === b || !characterById.has(a) || !characterById.has(b)) break;
        let bond: Bond | undefined = next.bonds.find((x) => x.characterIds[0] === a && x.characterIds[1] === b);
        if (!bond) {
          bond = { characterIds: [a, b], closeness: DEFAULT_CLOSENESS };
          next.bonds.push(bond);
        }
        bond.closeness = shift(bond, bond.closeness, effect.delta);
        break;
      }
    }
  }
  return next;
}

/** 出来事の記録を履歴に足す（元の状態は変更しない）。ターンと日付は変えない */
export function appendEvent(state: WorldState, record: EventRecord): WorldState {
  const next = structuredClone(state);
  next.eventHistory.push(structuredClone(record));
  return next;
}

/**
 * 検証済みのイベントを世界状態に適用し、ターンと日付を進めた新しい状態を返す（元の状態は変更しない）。
 * 状態の変更は WorldEffect で許可されたものだけ。
 */
export function applyEvent(state: WorldState, event: EventCandidate, at: string): WorldState {
  const turn = state.turn + 1;
  const next = appendEvent(applyEffects(state, event.effects, event.id), {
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
