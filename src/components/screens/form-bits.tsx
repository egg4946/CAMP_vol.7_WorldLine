"use client";

import { useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** 入力欄の見た目（パネルの上に置く） */
export const fieldClass =
  "w-full rounded-md border border-input bg-background/60 px-3 py-2 text-base text-foreground placeholder:text-muted-foreground/70 outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40";

export function Chip({ selected, className, ...props }: ComponentProps<"button"> & { selected: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        "rounded-full border px-3 py-1.5 text-sm transition-colors",
        selected ? "border-accent bg-accent/15 text-accent" : "border-input bg-secondary text-foreground hover:border-ring/60",
        className,
      )}
      {...props}
    />
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="text-sm text-destructive">{message}</p>;
}

export function Section({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="font-dot text-base text-foreground">{title}</h2>
        {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** 候補チップを複数選び、自由に追加もできる欄 */
export function MultiChoice({
  options,
  value,
  onChange,
  max,
  maxLength,
  addLabel,
}: {
  options: readonly string[];
  value: string[];
  onChange: (next: string[]) => void;
  max: number;
  maxLength: number;
  addLabel: string;
}) {
  const [draft, setDraft] = useState("");
  const all = [...options, ...value.filter((v) => !options.includes(v))];
  const toggle = (item: string) => onChange(value.includes(item) ? value.filter((v) => v !== item) : [...value, item]);
  const add = () => {
    const item = draft.trim();
    if (item === "" || value.includes(item)) return setDraft("");
    onChange([...value, item]);
    setDraft("");
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {all.map((item) => (
          <Chip key={item} selected={value.includes(item)} onClick={() => toggle(item)}>
            {item}
          </Chip>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          className={fieldClass}
          value={draft}
          maxLength={maxLength}
          placeholder={addLabel}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              add();
            }
          }}
        />
        {/* 空欄のあいだは押せないが、薄くしすぎると文字に見えるので、ボタンの形は残す */}
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="h-auto shrink-0 self-stretch border-accent/60 px-4 font-dot text-accent disabled:opacity-60"
          onClick={add}
          disabled={draft.trim() === ""}
        >
          ＋ 追加
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {value.length} / {max}
      </p>
    </div>
  );
}

/** 待ち画面などで使う、地面の上を歩く主人公の小さな場面 */
export function Panel({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("rounded-lg border border-border bg-card p-4 sm:p-5", className)} {...props} />;
}
