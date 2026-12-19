import { OUTCOME_LABELS, RULE_VIOLATION_NOTE, STAT_LABELS } from "@/lib/copy";
import type { Stat } from "@/lib/engine/schema";
import type { TurnResult } from "@/lib/turn/turn-result";
import { cn } from "@/lib/utils";

const STATS = Object.keys(STAT_LABELS) as Stat[];

/** このターンの結果（取った行動・成否・数値の増減・世界の出来事）。物語の上に、ひと目で分かる大きさで出す */
export function TurnResultCard({
  result,
  deltas,
  trust,
  characters,
}: {
  result: TurnResult;
  deltas: Record<Stat, number> | null;
  /** 登場人物の信頼の増減（ID → 差） */
  trust: Record<string, number> | null;
  characters: { id: string; name: string }[];
}) {
  const stats = deltas ? STATS.flatMap((k) => (deltas[k] === 0 ? [] : [{ key: k, label: STAT_LABELS[k], v: deltas[k] }])) : [];
  const people = trust ? characters.flatMap((c) => (trust[c.id] ? [{ key: c.id, label: `${c.name}の信頼`, v: trust[c.id] }] : [])) : [];
  const changed = [...stats, ...people];
  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-card px-4 py-3 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2 motion-safe:duration-500",
        result.outcome === "success" && "border-primary/60",
        result.outcome === "partial" && "border-accent/60",
        result.outcome === "failure" && "border-destructive/60",
        result.outcome === null && "border-border",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {result.outcome && (
          <span
            className={cn(
              "rounded-sm px-2.5 py-1 font-dot text-base leading-none",
              result.outcome === "success" && "bg-primary text-primary-foreground",
              result.outcome === "partial" && "bg-accent text-accent-foreground",
              result.outcome === "failure" && "bg-destructive text-white",
            )}
          >
            {OUTCOME_LABELS[result.outcome]}
          </span>
        )}
        <p className="min-w-0 flex-1 text-sm leading-relaxed">
          <span className="text-muted-foreground">あなたの行動：</span>「{result.action}」
        </p>
      </div>
      {result.ruleViolation && <p className="text-sm text-destructive">{RULE_VIOLATION_NOTE}</p>}
      {changed.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="数値の変化">
          {changed.map(({ key, label, v }) => (
            <li
              key={key}
              className={cn(
                "rounded-sm border px-2 py-0.5 font-dot text-sm",
                v > 0 ? "border-primary/50 text-primary" : "border-destructive/50 text-destructive",
              )}
            >
              {label} {v > 0 ? `+${v}` : `−${-v}`}
            </li>
          ))}
        </ul>
      )}
      {result.events.length > 0 && (
        <ul className="flex flex-col gap-0.5 font-dot text-sm text-accent">
          {result.events.map((title, i) => (
            <li key={i}>出来事：{title}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
