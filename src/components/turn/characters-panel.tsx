import type { z } from "zod";
import { PixelPerson } from "@/components/pixel/pixel-person";
import type { PublicWorldState } from "@/contracts/schemas";
import { relationshipNoteOf } from "@/lib/turn/character-note";
import { cn } from "@/lib/utils";

type State = z.infer<typeof PublicWorldState>;

/** 右：登場人物（ドット絵・名前・役割・信頼・関係）。身近な人から作った人物に印 */
export function CharactersPanel({ characters, trustDeltas = null }: { characters: State["characters"]; trustDeltas?: Record<string, number> | null }) {
  if (characters.length === 0) return <p className="text-sm text-muted-foreground">まだ登場人物はいません。</p>;
  return (
    <ul className="flex flex-col gap-3">
      {characters.map((c) => {
        const note = relationshipNoteOf(c);
        const delta = trustDeltas?.[c.id] ?? 0;
        return (
          <li key={c.id} className="flex gap-3">
            <PixelPerson id={c.id} scale={2} className="shrink-0" />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="flex items-center gap-2">
                <span className="font-dot">{c.name}</span>
                {c.registeredPersonId !== null && (
                  <span className="rounded-sm border border-accent/50 px-1 text-[10px] text-accent" title="あなたが登録した身近な人">
                    身近な人
                  </span>
                )}
              </p>
              <p className="text-xs text-muted-foreground">{c.role}</p>
              <div className="flex items-center gap-2 text-xs">
                <span className="font-dot text-muted-foreground">信頼</span>
                <span className="relative h-1.5 flex-1 overflow-hidden rounded-sm bg-secondary">
                  <span className="absolute inset-y-0 left-0 bg-primary" style={{ width: `${c.trust}%` }} />
                </span>
                <span className="font-dot text-primary">{c.trust}</span>
                {/* 前のターンからの増減（主人公の数値と同じ見せ方） */}
                {delta !== 0 && (
                  <span className={cn("font-dot motion-safe:animate-pulse", delta > 0 ? "text-primary" : "text-destructive")}>
                    {delta > 0 ? `+${delta}` : delta}
                  </span>
                )}
              </div>
              {note !== null && <p className="text-xs leading-relaxed">{note}</p>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** 世界のルール */
export function RulesPanel({ rules }: { rules: State["rules"] }) {
  return (
    <ol className="flex flex-col gap-2 text-sm leading-relaxed">
      {rules.map((r, i) => (
        <li key={r.id} className="flex gap-2">
          <span className="shrink-0 font-dot text-accent">{i + 1}</span>
          {/* 空白の無い長い文字列（英字など）も枠の中で折り返す */}
          <span className="min-w-0 flex-1 wrap-anywhere">{r.description}</span>
        </li>
      ))}
    </ol>
  );
}
