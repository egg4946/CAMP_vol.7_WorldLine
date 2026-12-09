import { WalkingHero } from "@/components/pixel/walking-hero";
import { StoryView } from "@/components/turn/story-view";
import { OUTCOME_LABELS } from "@/lib/copy";
import type { AdvanceView } from "@/lib/turn/advance";
import { cn } from "@/lib/utils";

/** 次のターンが流れてくる様子（設計書 5.5「行動して進める」）。物語の下に出す */
export function AdvanceProgress({ view }: { view: AdvanceView }) {
  if (view.phase !== "running" && view.phase !== "done") return null;
  const waiting = view.queuedPosition !== null;
  const simulating = !waiting && view.outcome === null && view.text === "";

  return (
    <div className="flex flex-col gap-4 border-t border-dashed border-border pt-4" aria-live="polite">
      {waiting && (
        // position は「前に待っている数+1」。「あと0人」にならないよう、そのまま出す
        <p className="font-dot text-sm text-muted-foreground">順番を待っています（あと{view.queuedPosition}人）</p>
      )}
      {simulating && (
        <div className="flex items-end gap-3" role="status">
          <WalkingHero scale={2} />
          <p className="font-dot text-sm text-primary">世界が動いています…</p>
        </div>
      )}
      {view.outcome && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span
            className={cn(
              "rounded-sm border px-1.5 py-0.5 font-dot text-[11px]",
              view.outcome.level === "success" && "border-primary/60 text-primary",
              view.outcome.level === "partial" && "border-accent/60 text-accent",
              view.outcome.level === "failure" && "border-destructive/60 text-destructive",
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
