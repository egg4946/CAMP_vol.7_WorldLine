/**
 * premise（能力・出来事）の出番と、能力の発動の記録（設計書 2026-12-19 試遊2回目 4）。
 * 「物語に出た」（premiseLastSeenTurn。強制の判定だけに使う）と「実際に発動した」（abilityLastActivatedAt。同じ日の発動の判定）を分ける。
 * 世界の出来事は能力を発動させない（発動は主人公の行動だけ）ので、world_change の余波では abilityLastActivatedAt を変えない。
 */
import type { WorldState } from "./schema";
import { sameLocalDay } from "./time";

/** world_change の出来事を採用したときの習熟の伸び */
export const PREMISE_MASTERY_GAIN = 2;

/** 何ターン premise が出なければ、world_change の出来事を生成するか */
const PREMISE_DUE_TURNS = 2;

/** その日時に能力を使えるか：使える / その日はもう発動した / 分からない（古い状態） */
export type AbilityStatus = "available" | "used" | "unknown";

export function abilityStatusAt(state: WorldState, at: string): AbilityStatus {
  const last = state.abilityLastActivatedAt;
  if (last === undefined) return "unknown";
  if (last === null) return "available";
  return sameLocalDay(last, at) ? "used" : "available";
}

/**
 * 選択肢の use_ability の決まり。
 * require＝ちょうど1件 / optional＝0〜1件（決断待ちで、今日まだ使える） / forbid＝0件（今日もう発動・分からない） / none＝決まりなし（能力が無い）
 */
export type AbilityChoiceRule = "require" | "optional" | "forbid" | "none";

export function abilityChoiceRule(state: WorldState): AbilityChoiceRule {
  if (state.protagonist.abilities.length === 0) return "none";
  if (abilityStatusAt(state, state.currentDate) !== "available") return "forbid";
  return state.pendingDecision === null ? "require" : "optional";
}

/** 進める元のターンの時点で、premise が丸2ターン物語に出ていないか */
export function isPremiseDue(start: WorldState): boolean {
  return start.turn - (start.premiseLastSeenTurn ?? 0) >= PREMISE_DUE_TURNS;
}

/** premise が物語に出たことを記録する（元を変えない） */
export function markPremiseSeen(state: WorldState, turn: number): WorldState {
  return { ...structuredClone(state), premiseLastSeenTurn: turn };
}

/** 能力を実際に発動したことを記録する（元を変えない） */
export function markAbilityActivated(state: WorldState, at: string): WorldState {
  return { ...structuredClone(state), abilityLastActivatedAt: at };
}

/**
 * 古い状態（発動の記録なし）で、ターンのあいだに日をまたぎ、発動も無かったなら、記録を始める（null にする）。
 * そのターンの終わりの日には発動が無いと分かるため。それ以外は end のまま
 */
export function startAbilityRecordIfKnown(start: WorldState, end: WorldState, activated: boolean): WorldState {
  if (end.abilityLastActivatedAt !== undefined || activated || sameLocalDay(start.currentDate, end.currentDate)) return end;
  return { ...structuredClone(end), abilityLastActivatedAt: null };
}
