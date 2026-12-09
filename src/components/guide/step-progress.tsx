"use client";

import { Fragment, Suspense, use } from "react";
import { browser } from "react-dom";
import { sessionStore } from "@/lib/browser-storage";
import { SETUP_STEPS, stepStates, type SetupStepId, type StepState } from "@/lib/guide/steps";
import { PREMISE_KEY } from "@/lib/persona-form";
import { cn } from "@/lib/utils";

const MARKS = ["①", "②", "③", "④"];

const STATE_CLASS: Record<StepState, string> = {
  done: "text-primary",
  current: "text-accent border-b-2 border-accent",
  todo: "text-muted-foreground",
};

/**
 * 世界線を作るまでの4段階のうち、今どこか（設計書 2026-12-09 5.3）。
 * showPremise のときは、選んだ「もしも」を下に1行で出す（無ければ出さない）
 */
export function StepProgress({ current, showPremise }: { current: SetupStepId; showPremise: boolean }) {
  const states = stepStates(current);

  return (
    <div className="flex flex-col gap-2">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 font-dot text-sm" aria-label="進み具合">
        {SETUP_STEPS.map((step, i) => {
          const state = states[step.id];
          return (
            <Fragment key={step.id}>
              {i > 0 && <li aria-hidden className="h-px w-3 bg-border sm:w-6" />}
              <li className={cn("pb-0.5", STATE_CLASS[state])} aria-current={state === "current" ? "step" : undefined}>
                {MARKS[i]}
                {/* スマホ幅では、今の段階だけ名前を出す */}
                <span className={cn("ml-1", state !== "current" && "hidden sm:inline")}>{step.label}</span>
                {state === "done" && <span className="sr-only">（済み）</span>}
              </li>
            </Fragment>
          );
        })}
      </ol>
      {showPremise && (
        <Suspense fallback={null}>
          <PremiseLine />
        </Suspense>
      )}
    </div>
  );
}

/** 選んだ「もしも」の1行。無ければ出さない */
function PremiseLine() {
  use(browser("選んだ「もしも」は sessionStorage にある"));
  const premise = sessionStore().get(PREMISE_KEY);
  if (!premise) return null;
  return (
    <p className="truncate text-sm text-muted-foreground">
      もしも：<span className="text-foreground">{premise}</span>
    </p>
  );
}
