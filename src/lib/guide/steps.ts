/**
 * はじめての人の案内：世界線を作るまでの段階（設計書 2026-12-09 5.3）。
 * 「もしも」を選ぶのは番号の無い入口なので、段階には入れない。
 */

export type SetupStepId = "profile" | "understanding" | "rules" | "story";

export const SETUP_STEPS: readonly { id: SetupStepId; label: string }[] = [
  { id: "profile", label: "あなたのこと" },
  { id: "understanding", label: "AIの理解" },
  { id: "rules", label: "世界のルール" },
  { id: "story", label: "物語" },
];

export type StepState = "done" | "current" | "todo";

/** 今の段階より前は済み、今の段階は今、後はまだ */
export function stepStates(current: SetupStepId): Record<SetupStepId, StepState> {
  const at = SETUP_STEPS.findIndex((s) => s.id === current);
  const entries = SETUP_STEPS.map((s, i): [SetupStepId, StepState] => [s.id, i < at ? "done" : i === at ? "current" : "todo"]);
  return Object.fromEntries(entries) as Record<SetupStepId, StepState>;
}
