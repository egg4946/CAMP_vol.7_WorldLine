/** このターンに何が起きたか（取った行動・その成否・世界の出来事）。ターン画面の先頭に出す */
import type { z } from "zod";
import type { ChoiceTaken, PublicWorldState } from "@/contracts/schemas";
import { ACTION_EVENT_ID_PREFIX, type OutcomeLevel } from "@/lib/engine/schema";

type State = Pick<z.infer<typeof PublicWorldState>, "turn" | "eventHistory">;

export type TurnResult = {
  /** 取った行動（選んだ選択肢の文、または自由入力の文） */
  action: string;
  /** 行動の成否。記録が見つからなければ null */
  outcome: OutcomeLevel | null;
  /** このターンに起きた世界の出来事の題 */
  events: string[];
  /** 行動が世界のルールに反した（抽選せずに失敗にした）ときだけ true（設計書 2026-12-19 試遊2回目 11） */
  ruleViolation?: true;
};

export function turnResultOf(state: State, taken: z.infer<typeof ChoiceTaken> | null): TurnResult | null {
  if (taken === null) return null;
  const records = state.eventHistory.filter((e) => e.turn === state.turn);
  const actionRecord = records.find((e) => e.id.startsWith(ACTION_EVENT_ID_PREFIX));
  return {
    action: taken.type === "choice" ? taken.label : taken.text,
    outcome: actionRecord?.outcome ?? null,
    events: records.filter((e) => !e.id.startsWith(ACTION_EVENT_ID_PREFIX)).map((e) => e.title),
    ...(actionRecord?.ruleViolation ? { ruleViolation: true as const } : {}),
  };
}
