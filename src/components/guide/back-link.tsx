import Link from "next/link";
import { stepBack, type SetupStepId } from "@/lib/guide/steps";

/** 世界線を作るまでの段階で、1つ前へ戻るリンク（①はタイトルへ）。行き先が無い段階では出さない */
export function BackLink({ step }: { step: SetupStepId }) {
  const back = stepBack(step);
  if (!back) return null;
  return (
    <Link
      href={back.href}
      className="flex w-fit items-center gap-1 py-1 font-dot text-sm text-muted-foreground hover:text-foreground"
    >
      <span aria-hidden>←</span>
      {back.label}
    </Link>
  );
}
