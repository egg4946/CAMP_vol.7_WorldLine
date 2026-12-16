"use client";

import { useEffect, useRef, useState } from "react";
import { WalkingHero } from "@/components/pixel/walking-hero";
import { StoryView } from "@/components/turn/story-view";
import { OUTCOME_LABELS } from "@/lib/copy";
import type { AdvanceView } from "@/lib/turn/advance";
import { progressMessage } from "@/lib/turn/progress";
import { cn } from "@/lib/utils";

/** 次のターンが流れてくる様子（設計書 5.5「行動して進める」）。進めているあいだは選択肢の代わりにここを出す */
export function AdvanceProgress({ view }: { view: AdvanceView }) {
  if (view.phase !== "running" && view.phase !== "done") return null;
  return <Running view={view} />;
}

function Running({ view }: { view: AdvanceView }) {
  const box = useRef<HTMLDivElement>(null);
  const [seconds, setSeconds] = useState(0);

  // 進め始めたら、待ちの表示が見える位置までスクロールする（選択肢を押した場所が画面の下でも気づけるように）
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.current?.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div ref={box} className="flex scroll-mb-24 flex-col gap-4 rounded-lg border border-primary/40 bg-card p-4" aria-live="polite">
      <div className="flex items-end gap-4" role="status">
        <WalkingHero scale={3} />
        <div className="flex min-w-0 flex-1 flex-col gap-1 pb-1">
          <p className="font-dot text-base text-primary">{progressMessage(view)}</p>
          <p className="text-xs text-muted-foreground">
            AIが次のターンを作っています。少し時間がかかります<span className="font-dot">（{seconds}秒）</span>
          </p>
        </div>
      </div>
      {view.outcome && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span
            className={cn(
              "rounded-sm px-2 py-0.5 font-dot text-sm",
              view.outcome.level === "success" && "bg-primary text-primary-foreground",
              view.outcome.level === "partial" && "bg-accent text-accent-foreground",
              view.outcome.level === "failure" && "bg-destructive text-white",
            )}
          >
            {OUTCOME_LABELS[view.outcome.level]}
          </span>
          <span className="leading-relaxed">{view.outcome.summary}</span>
        </div>
      )}
      {view.eventTitle && <p className="font-dot text-sm text-accent">出来事：{view.eventTitle}</p>}
      {view.text !== "" && <StoryView text={view.text} tentative={view.tentative} />}
    </div>
  );
}
