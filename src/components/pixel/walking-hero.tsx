"use client";

import { useEffect, useState } from "react";
import { PROTAGONIST_SPRITE_ID, spriteFor } from "@/lib/pixel/sprite";
import { PixelPersonGlyph } from "./pixel-person";

/** 待ち画面で歩く主人公（2コマ）。動きを減らす設定なら止める */
export function WalkingHero({ scale = 3 }: { scale?: number }) {
  const [step, setStep] = useState<0 | 1>(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setStep((s) => (s === 0 ? 1 : 0)), 400);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <svg viewBox="0 -1 16 25" width={16 * scale} height={25 * scale} aria-hidden style={{ imageRendering: "pixelated" }}>
      <g transform={step === 1 ? "translate(0 -1)" : undefined}>
        <PixelPersonGlyph look={spriteFor(PROTAGONIST_SPRITE_ID)} step={step} />
      </g>
    </svg>
  );
}
