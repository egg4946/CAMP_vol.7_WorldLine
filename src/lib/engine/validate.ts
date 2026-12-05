import type { EventCandidate, UserPersona, WorldState } from "./schema";

export type ValidationIssue = {
  code:
    | "UNKNOWN_CAUSE_EVENT"
    | "UNKNOWN_CHARACTER"
    | "UNKNOWN_PERSONA_FACT"
    | "REJECTED_PERSONA_FACT"
    | "KNOWLEDGE_NOT_ESTABLISHED"
    | "UNKNOWN_FACT"
    | "FACT_UNKNOWN_TO_PROTAGONIST"
    | "DUPLICATE_FACT"
    | "DUPLICATE_EVENT_ID"
    | "DUPLICATE_THREAD"
    | "UNKNOWN_THREAD"
    | "THREAD_ALREADY_RESOLVED"
    | "MONEY_NOT_TRACKED"
    | "NEGATIVE_MONEY"
    | "DECISION_QUESTION_MISSING";
  message: string;
};

/**
 * イベント候補が現在の世界状態と矛盾しないかをプログラムで検査する。
 * 「研究機関が能力を知る経緯がない」のような、知識の伝わり方の矛盾もここで弾く。
 * 世界法則との意味的な矛盾（時間停止が10秒を超える等）はLLMの評価に任せる。
 *
 * effects は applyEvent と同じく先頭から順に適用される前提で検査する
 * （同じ候補の中で追加した事実・伏線は、それ以降の効果から参照できる。IDの重複は許さない）。
 */
export function validateCandidate(
  state: WorldState,
  persona: UserPersona,
  candidate: EventCandidate,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const eventIds = new Set(state.eventHistory.map((e) => e.id));
  const characters = new Map(state.characters.map((c) => [c.id, c]));
  const factIds = new Set(state.facts.map((f) => f.id));
  const threads = new Map(state.threads.map((t) => [t.id, { resolved: t.resolved }]));
  const personaFacts = new Map(persona.facts.map((f) => [f.id, f]));

  // 決断が必要な出来事で時間を止めるとき、何への決断かを残すため（設計書 6.6）
  // 空白だけの問いも、問いが無いのと同じに扱う
  if (candidate.requiresPlayerDecision && !candidate.decisionQuestion?.trim()) {
    issues.push({ code: "DECISION_QUESTION_MISSING", message: "決断が必要な出来事に、主人公への問いが無い" });
  }

  if (eventIds.has(candidate.id)) {
    issues.push({ code: "DUPLICATE_EVENT_ID", message: `イベントID ${candidate.id} はすでに履歴にある` });
  }

  for (const id of candidate.causeEventIds) {
    if (!eventIds.has(id)) {
      issues.push({ code: "UNKNOWN_CAUSE_EVENT", message: `原因イベント ${id} は履歴に存在しない` });
    }
  }

  for (const id of candidate.involvedCharacterIds) {
    if (!characters.has(id)) {
      issues.push({ code: "UNKNOWN_CHARACTER", message: `登場人物 ${id} は存在しない` });
    }
  }

  for (const id of candidate.relatedPersonaFactIds) {
    const fact = personaFacts.get(id);
    if (!fact) {
      issues.push({ code: "UNKNOWN_PERSONA_FACT", message: `人物像 ${id} は存在しない` });
    } else if (fact.status === "rejected") {
      issues.push({ code: "REJECTED_PERSONA_FACT", message: `人物像 ${id} は本人に否定されている` });
    }
  }

  for (const req of candidate.requiredKnowledge) {
    const character = characters.get(req.characterId);
    if (!character) {
      issues.push({ code: "UNKNOWN_CHARACTER", message: `登場人物 ${req.characterId} は存在しない` });
    } else if (!character.knownFactIds.includes(req.factId)) {
      issues.push({
        code: "KNOWLEDGE_NOT_ESTABLISHED",
        message: `${character.name} が事実 ${req.factId} を知る経緯が存在しない`,
      });
    }
  }

  let money = state.protagonist.money;
  for (const effect of candidate.effects) {
    switch (effect.type) {
      case "reveal_fact":
        if (!factIds.has(effect.factId)) {
          issues.push({ code: "UNKNOWN_FACT", message: `事実 ${effect.factId} は存在しない` });
        }
        for (const id of effect.characterIds) {
          if (!characters.has(id)) {
            issues.push({ code: "UNKNOWN_CHARACTER", message: `登場人物 ${id} は存在しない` });
          }
        }
        break;
      case "add_fact":
        if (factIds.has(effect.fact.id)) {
          issues.push({ code: "DUPLICATE_FACT", message: `事実 ${effect.fact.id} はすでに存在する` });
        }
        factIds.add(effect.fact.id);
        for (const id of effect.characterIds) {
          if (!characters.has(id)) {
            issues.push({ code: "UNKNOWN_CHARACTER", message: `登場人物 ${id} は存在しない` });
          }
        }
        break;
      case "change_money":
        if (money === null) {
          issues.push({ code: "MONEY_NOT_TRACKED", message: "この世界線では所持金を扱わない" });
        } else {
          money += effect.delta;
          if (money < 0) {
            issues.push({ code: "NEGATIVE_MONEY", message: "所持金がマイナスになる" });
          }
        }
        break;
      case "add_memory":
      case "relationship_change":
        if (!characters.has(effect.characterId)) {
          issues.push({ code: "UNKNOWN_CHARACTER", message: `登場人物 ${effect.characterId} は存在しない` });
        }
        break;
      case "resolve_thread": {
        const thread = threads.get(effect.threadId);
        if (!thread) {
          issues.push({ code: "UNKNOWN_THREAD", message: `伏線 ${effect.threadId} は存在しない` });
        } else if (thread.resolved) {
          issues.push({ code: "THREAD_ALREADY_RESOLVED", message: `伏線 ${effect.threadId} は解決済み` });
        } else {
          thread.resolved = true;
        }
        break;
      }
      case "open_thread":
        if (threads.has(effect.thread.id)) {
          issues.push({ code: "DUPLICATE_THREAD", message: `伏線 ${effect.thread.id} はすでに存在する` });
        } else {
          threads.set(effect.thread.id, { resolved: false });
        }
        break;
      case "change_trust":
        if (!characters.has(effect.characterId)) {
          issues.push({ code: "UNKNOWN_CHARACTER", message: `登場人物 ${effect.characterId} は存在しない` });
        }
        break;
      case "change_bond":
        for (const id of effect.characterIds) {
          if (!characters.has(id)) {
            issues.push({ code: "UNKNOWN_CHARACTER", message: `登場人物 ${id} は存在しない` });
          }
        }
        break;
      case "add_goal":
      case "remove_goal":
      case "change_stat":
        break;
    }
  }

  return issues;
}
