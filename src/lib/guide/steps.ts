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

/** 段階ごとの「戻る」の行き先。①はもしもを選ぶタイトルへ、②③は1つ前の段階へ */
const STEP_BACK: Record<SetupStepId, { href: string; label: string } | null> = {
  profile: { href: "/", label: "タイトルへ戻る" },
  understanding: { href: "/start", label: "あなたのことへ戻る" },
  rules: { href: "/me", label: "AIの理解へ戻る" },
  // ターンの画面は上の帯に世界線の一覧とトップへのボタンがあるので、段階の戻るは出さない
  story: null,
};

export function stepBack(step: SetupStepId): { href: string; label: string } | null {
  return STEP_BACK[step];
}

export type StepState = "done" | "current" | "todo";

/** 今の段階より前は済み、今の段階は今、後はまだ */
export function stepStates(current: SetupStepId): Record<SetupStepId, StepState> {
  const at = SETUP_STEPS.findIndex((s) => s.id === current);
  const entries = SETUP_STEPS.map((s, i): [SetupStepId, StepState] => [s.id, i < at ? "done" : i === at ? "current" : "todo"]);
  return Object.fromEntries(entries) as Record<SetupStepId, StepState>;
}
