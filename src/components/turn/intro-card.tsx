"use client";

import type { z } from "zod";
import { PixelPerson } from "@/components/pixel/pixel-person";
import { Button } from "@/components/ui/button";
import type { PublicWorldState } from "@/contracts/schemas";
import { PROTAGONIST_SPRITE_ID } from "@/lib/pixel/sprite";
import { RulesPanel } from "./characters-panel";

type State = z.infer<typeof PublicWorldState>;

/** 「この世界線の始まり」カード（最初のターンを初めて開いたとき） */
export function IntroCard({ title, state, onStart }: { title: string; state: State; onStart: () => void }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-4 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="intro-title">
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col gap-5 overflow-y-auto rounded-lg border border-primary/40 bg-card p-5 shadow-wl-glow">
        <p className="font-dot text-xs tracking-widest text-primary">この世界線の始まり</p>
        <h2 id="intro-title" className="font-dot text-2xl leading-snug">
          {title}
        </h2>
        <div className="flex flex-col gap-1">
          <p className="font-dot text-xs text-muted-foreground">起きた出来事</p>
          <p className="leading-relaxed">{state.premise}</p>
        </div>
        <div className="flex flex-col gap-2">
          <p className="font-dot text-xs text-muted-foreground">世界のルール</p>
          <RulesPanel rules={state.rules} />
        </div>
        <div className="flex items-center gap-3">
          <PixelPerson id={PROTAGONIST_SPRITE_ID} scale={2} />
          <div className="flex flex-col text-sm">
            <span className="font-dot">主人公：あなた</span>
            <span className="text-muted-foreground">{state.protagonist.occupation}</span>
          </div>
        </div>
        <Button size="lg" className="h-11 font-dot text-base" onClick={onStart} autoFocus>
          物語を始める
        </Button>
      </div>
    </div>
  );
}
