import type { z } from "zod";
import { PixelPerson } from "@/components/pixel/pixel-person";
import type { PublicWorldState } from "@/contracts/schemas";
import type { Stat } from "@/lib/engine/schema";
import { STAT_HELP, STAT_LABELS } from "@/lib/copy";
import { PROTAGONIST_SPRITE_ID } from "@/lib/pixel/sprite";
import { cn } from "@/lib/utils";

type Protagonist = z.infer<typeof PublicWorldState>["protagonist"];
type Deltas = Record<Stat, number> | null;

const STATS = Object.keys(STAT_LABELS) as Stat[];

function Delta({ value }: { value: number | undefined }) {
  if (value === undefined || value === 0) return null;
  return (
    <span className={cn("font-dot text-xs motion-safe:animate-pulse", value > 0 ? "text-primary" : "text-destructive")}>
      {value > 0 ? `+${value}` : value}
    </span>
  );
}

export function StatBars({ stats, deltas }: { stats: Protagonist["stats"]; deltas: Deltas }) {
  return (
    <ul className="flex flex-col gap-2">
      {STATS.map((key) => (
        <li key={key} className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2 text-sm">
            <span className="w-10 shrink-0 font-dot">{STAT_LABELS[key]}</span>
            <span className="relative h-2.5 flex-1 overflow-hidden rounded-sm bg-secondary">
              <span className="absolute inset-y-0 left-0 bg-primary shadow-wl-glow" style={{ width: `${stats[key]}%` }} />
            </span>
            <span className="w-8 text-right font-dot text-primary">{stats[key]}</span>
            <span className="w-7">
              <Delta value={deltas?.[key]} />
            </span>
          </div>
          {/* 何に効く数値か（行動の設計書 §6.1） */}
          <p className="text-[11px] leading-snug text-muted-foreground">{STAT_HELP[key]}</p>
        </li>
      ))}
    </ul>
  );
}

/** スマホ用：数値を1行に縮める */
export function StatLine({ stats, deltas }: { stats: Protagonist["stats"]; deltas: Deltas }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {STATS.map((key) => (
        <li key={key} className="flex items-center gap-1">
          <span className="font-dot text-muted-foreground">{STAT_LABELS[key].slice(0, 1)}</span>
          <span className="font-dot text-primary">{stats[key]}</span>
          <Delta value={deltas?.[key]} />
        </li>
      ))}
    </ul>
  );
}

/** 左：主人公（職業・所持金・能力・いまの目標・数値） */
export function ProtagonistPanel({ protagonist, deltas }: { protagonist: Protagonist; deltas: Deltas }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <PixelPerson id={PROTAGONIST_SPRITE_ID} scale={3} label="あなた" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-dot">あなた</p>
          <p className="text-sm text-muted-foreground">{protagonist.occupation}</p>
          {protagonist.money !== null && <p className="font-dot text-sm text-accent">¥{protagonist.money.toLocaleString("ja-JP")}</p>}
        </div>
      </div>
      <StatBars stats={protagonist.stats} deltas={deltas} />
      {protagonist.abilities.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="font-dot text-xs text-muted-foreground">能力</p>
          <ul className="flex flex-col gap-1 text-sm leading-relaxed">
            {protagonist.abilities.map((a) => (
              <li key={a}>・{a}</li>
            ))}
          </ul>
        </div>
      )}
      {protagonist.currentGoals.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="font-dot text-xs text-muted-foreground">いまの目標</p>
          <ul className="flex flex-col gap-1 text-sm leading-relaxed">
            {protagonist.currentGoals.map((g) => (
              <li key={g}>・{g}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
