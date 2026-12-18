"use client";

import { useState } from "react";
import type { z } from "zod";
import { useConsent } from "@/components/consent/consent-provider";
import { Button } from "@/components/ui/button";
import type { PublicWorldState } from "@/contracts/schemas";
import type { TimeSkip } from "@/lib/engine/schema";
import { CHOICE_INTRO, CHOICE_KIND_HELP, CHOICE_KIND_LABELS, PRIVACY_NOTICE, TIME_SKIP_LABELS, TIME_SKIP_QUESTION } from "@/lib/copy";
import type { Choice } from "@/lib/screen-api";
import { cn } from "@/lib/utils";
import { Chip, fieldClass } from "@/components/screens/form-bits";

type TimeSkipT = z.infer<typeof TimeSkip>;
const SKIPS = Object.keys(TIME_SKIP_LABELS) as TimeSkipT[];

/**
 * 進める時間・選択肢（番号つきのカード）・自分で行動を書く。決断が必要なときは「大きな決断」のカードで囲む。
 * 進める時間は、行動を選ぶ前に決めるので選択肢の上に置く（設計書 2026-12-09 5.6）
 */
export function ChoiceList({
  choices,
  pendingDecision,
  disabled,
  selectedChoiceId,
  onChoose,
  onFreeText,
  timeSkip,
  onTimeSkip,
}: {
  choices: Choice[];
  pendingDecision: z.infer<typeof PublicWorldState>["pendingDecision"];
  disabled: boolean;
  selectedChoiceId?: string | null;
  onChoose: (choiceId: string) => void;
  onFreeText: (text: string) => void;
  timeSkip: TimeSkipT;
  onTimeSkip: (skip: TimeSkipT) => void;
}) {
  const { ensureConsent } = useConsent();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState("");

  const openWriting = async () => {
    // 自分で行動を書く欄は、開く前に同意を求める（設計書 5.0）
    if (await ensureConsent()) setWriting(true);
  };

  const cards = (
    <ol className="flex flex-col gap-2">
      {choices.map((c, i) => (
        <li key={c.id}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChoose(c.id)}
            className={cn(
              "flex min-h-11 w-full items-center gap-3 rounded-lg border bg-wl-choice px-4 py-3 text-left transition-colors",
              "enabled:hover:border-accent disabled:opacity-60",
              selectedChoiceId === c.id ? "border-accent" : "border-wl-choice-border",
            )}
          >
            <span className="font-dot text-accent">{i + 1}</span>
            <span className="flex-1 leading-relaxed">{c.label}</span>
            <span
              className={cn(
                "shrink-0 rounded-sm border px-1.5 py-0.5 text-[10px]",
                c.kind === "unexpected" ? "border-wl-unexpected/60 text-wl-unexpected" : "border-primary/50 text-primary",
              )}
            >
              {CHOICE_KIND_LABELS[c.kind]}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );

  return (
    <div className="flex flex-col gap-4">
      <div data-tour="time" className="flex flex-col gap-2">
        <p className="font-dot text-xs text-muted-foreground">{TIME_SKIP_QUESTION}</p>
        <div className="flex flex-wrap gap-2">
          {SKIPS.map((s) => (
            <Chip key={s} selected={timeSkip === s} disabled={disabled} className="min-h-9" onClick={() => onTimeSkip(s)}>
              {TIME_SKIP_LABELS[s]}
            </Chip>
          ))}
        </div>
      </div>

      <p className="text-xs text-muted-foreground">{CHOICE_INTRO}</p>

      <div data-tour="choices" className="flex flex-col gap-4">
        {pendingDecision ? (
          <div className="flex flex-col gap-3 rounded-lg border-2 border-accent/70 bg-accent/5 p-3">
            <p className="font-dot text-xs text-accent">大きな決断</p>
            <p className="font-dot text-base leading-relaxed">{pendingDecision.question}</p>
            {cards}
          </div>
        ) : (
          cards
        )}

        {!writing ? (
          <Button variant="outline" size="lg" className="h-11 self-start font-dot" disabled={disabled} onClick={() => void openWriting()}>
            ✎ 自分で行動を書く
          </Button>
        ) : (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
            <p className="text-xs text-accent">{PRIVACY_NOTICE}</p>
            <textarea
              className={cn(fieldClass, "min-h-20 leading-relaxed")}
              value={text}
              maxLength={200}
              aria-label="自分で書く行動"
              placeholder="例：思い切って隣の席の人に話しかける"
              onChange={(e) => setText(e.target.value)}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{text.length} / 200</span>
              <Button size="lg" className="h-11 font-dot" disabled={disabled || text.trim() === ""} onClick={() => onFreeText(text.trim())}>
                この行動で進む
              </Button>
            </div>
          </div>
        )}
      </div>

      <p className="text-xs text-muted-foreground">{CHOICE_KIND_HELP}</p>
    </div>
  );
}
