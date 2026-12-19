/**
 * プレイヤーの行動（行動の形）の検証・成功確率・抽選・結果（設計書 6.4・6.5）。
 * 成否はプログラムが数値から決める。行動の結果で新しい事実や伏線は増やさない（増えるのは世界の出来事だけ）。
 */
import { appendEvent, applyEffects } from "./apply";
import type { Rng } from "./scoring";
import { ACTION_EVENT_ID_PREFIX } from "./schema";
import type {
  ActionApproach,
  ActionIntent,
  ActionKind,
  ActionOutcome,
  EventCategory,
  OutcomeLevel,
  Stat,
  WorldEffect,
  WorldState,
} from "./schema";
import type { ValidationIssue } from "./validate";

/** 行動の種類ごとに効く主人公の数値 */
const STAT_BY_KIND: Record<Exclude<ActionKind, "rest">, Stat> = {
  talk: "morale",
  confront: "morale",
  reveal: "morale",
  help: "stamina",
  work: "stamina",
  use_ability: "mastery",
  other: "morale",
};

/** やり方ごとの成功確率の補正と、変化の大きさ（慎重は確率が上がり変化が小さい、大胆はその逆） */
const APPROACH: Record<ActionApproach, { chance: number; scale: number }> = {
  careful: { chance: 0.1, scale: 0.6 },
  normal: { chance: 0, scale: 1 },
  bold: { chance: -0.1, scale: 1.5 },
};

const MIN_CHANCE = 0.05;
const MAX_CHANCE = 0.95;

/** 行動の形が今の状態で使えるか（相手は実在するか、事実は主人公が知っているか） */
export function validateIntent(intent: ActionIntent, state: WorldState): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (intent.targetCharacterId !== null && !state.characters.some((c) => c.id === intent.targetCharacterId)) {
    issues.push({ code: "UNKNOWN_CHARACTER", message: `登場人物 ${intent.targetCharacterId} は存在しない` });
  }
  if (intent.factId !== null) {
    const fact = state.facts.find((f) => f.id === intent.factId);
    if (!fact) {
      issues.push({ code: "UNKNOWN_FACT", message: `事実 ${intent.factId} は存在しない` });
    } else if (!fact.knownByProtagonist) {
      issues.push({ code: "FACT_UNKNOWN_TO_PROTAGONIST", message: `事実 ${intent.factId} を主人公は知らない` });
    }
  }
  return issues;
}

/** 行動の記録のカテゴリ */
export function actionCategory(kind: ActionKind): EventCategory {
  switch (kind) {
    case "talk":
    case "reveal":
    case "help":
    case "confront":
      return "relationship";
    case "use_ability":
    case "other":
      return "protagonist";
    case "work":
    case "rest":
      return "daily";
  }
}

/** 失敗が続いたとき、1回につき足す成功確率 */
const FAILURE_STREAK_BONUS = 0.15;
/** 失敗の連続を数える上限 */
const MAX_FAILURE_STREAK = 3;

/**
 * 直近に続いた行動の失敗の数（0〜3）。この状態の履歴（分岐元までの世界線）だけを見る。
 * 世界の出来事（outcome が null）は飛ばし、成功・一部成功で途切れる（設計書 2026-12-19 試遊の修正 3）
 */
export function failureStreak(state: WorldState): number {
  let streak = 0;
  for (let i = state.eventHistory.length - 1; i >= 0 && streak < MAX_FAILURE_STREAK; i--) {
    const { outcome } = state.eventHistory[i];
    if (outcome === null) continue;
    if (outcome !== "failure") break;
    streak++;
  }
  return streak;
}

/** 成功確率（rest は必ず成功。それ以外は 0.05〜0.95）。失敗が続いていれば、その分だけ上げる（上限は同じ） */
export function successChance(intent: ActionIntent, state: WorldState): number {
  if (intent.kind === "rest") return 1;
  const stat = state.protagonist.stats[STAT_BY_KIND[intent.kind]];
  let chance = 0.3 + (stat / 100) * 0.4;
  const target = state.characters.find((c) => c.id === intent.targetCharacterId);
  if (target) chance += ((target.trust - 50) / 100) * 0.3;
  chance += APPROACH[intent.approach].chance;
  chance += FAILURE_STREAK_BONUS * failureStreak(state);
  return Math.min(MAX_CHANCE, Math.max(MIN_CHANCE, Math.round(chance * 1000) / 1000));
}

/** 結果の表：結果の大きさごとの、基本の変化（やり方の大きさを掛ける前） */
const BASE = {
  success: { morale: 4, trust: 6 },
  partial: { morale: 1, trust: 2 },
  failure: { morale: -4, trust: -5 },
} as const satisfies Record<OutcomeLevel, { morale: number; trust: number }>;

function outcomeEffects(intent: ActionIntent, level: OutcomeLevel): WorldEffect[] {
  const scale = APPROACH[intent.approach].scale;
  const effects: WorldEffect[] = [];
  const stat = (s: Stat, delta: number) => effects.push({ type: "change_stat", stat: s, delta: Math.round(delta * scale) });
  const target = intent.targetCharacterId;

  if (intent.kind === "rest") {
    stat("stamina", 10);
    stat("morale", 3);
  } else {
    stat("morale", BASE[level].morale);
    if (target !== null) {
      // 対立は、うまくいっても関係が少し冷える
      const trust = BASE[level].trust + (intent.kind === "confront" ? -4 : 0) + (intent.kind === "help" && level !== "failure" ? 2 : 0);
      if (trust !== 0) effects.push({ type: "change_trust", characterId: target, delta: Math.round(trust * scale) });
    }
    switch (intent.kind) {
      case "help":
        stat("stamina", -3);
        break;
      case "work":
        stat("stamina", -4);
        if (level === "success") stat("reputation", 4);
        break;
      case "use_ability":
        stat("stamina", -5);
        stat("mastery", level === "success" ? 5 : level === "partial" ? 3 : 1);
        break;
      default:
        break;
    }
  }

  if (intent.kind === "reveal" && level === "success" && intent.factId !== null && target !== null) {
    effects.push({ type: "reveal_fact", factId: intent.factId, characterIds: [target] });
  }
  return effects;
}

/**
 * 行動の結果を抽選で決める（validateIntent に通った行動の形が前提）。
 * feasible=false（自由入力が世界のルールに反する）なら抽選せず必ず失敗。選択肢から選んだ行動では渡さない（既定 true）。
 * 成功の割合は successChance と同じ。残りを一部成功と失敗で半分ずつ分ける。
 */
export function resolveAction(intent: ActionIntent, state: WorldState, rng: Rng, options: { feasible?: boolean } = {}): ActionOutcome {
  const chance = successChance(intent, state);
  if (options.feasible === false) {
    // 世界のルール上できない行動は、実行できなかったものとして扱う（休んだ回復・能力の習熟・相手との関係などの効果を付けず、気力だけ下がる）
    return { level: "failure", chance, effects: [{ type: "change_stat", stat: "morale", delta: BASE.failure.morale }] };
  }
  const r = rng();
  const level: OutcomeLevel = r < chance ? "success" : r < chance + (1 - chance) / 2 ? "partial" : "failure";
  return { level, chance, effects: outcomeEffects(intent, level) };
}

/**
 * 行動の結果を適用し、行動の記録（ID は action-t<次のターン>）を履歴に足す。ターンと日付は変えない。
 * causeEventIds：前のターンの保留中の決断に応じた行動なら、その出来事のID
 * ruleViolation：世界のルールに反した自由入力（抽選せずに失敗にした）なら true。記録に残して画面に理由を出す
 */
export function applyAction(
  state: WorldState,
  intent: ActionIntent,
  outcome: ActionOutcome,
  at: string,
  options: { causeEventIds?: string[]; ruleViolation?: boolean } = {},
): { state: WorldState; eventId: string } {
  const turn = state.turn + 1;
  const eventId = `${ACTION_EVENT_ID_PREFIX}t${turn}`;
  const next = appendEvent(applyEffects(state, outcome.effects, eventId), {
    id: eventId,
    turn,
    at,
    title: intent.summary,
    summary: intent.summary,
    category: actionCategory(intent.kind),
    causeEventIds: options.causeEventIds ?? [],
    outcome: outcome.level,
    ...(options.ruleViolation ? { ruleViolation: true as const } : {}),
  });
  return { state: next, eventId };
}
