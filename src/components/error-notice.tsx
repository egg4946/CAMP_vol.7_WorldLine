"use client";

import { PixelPerson } from "@/components/pixel/pixel-person";
import { Button } from "@/components/ui/button";
import { actionLabel, describeError, type ErrorAction, type ErrorPlace } from "@/lib/errors/describe";
import { PROTAGONIST_SPRITE_ID } from "@/lib/pixel/sprite";
import { cn } from "@/lib/utils";

/** 押したボタンのすぐ近くに出すエラー（困った顔の主人公・文言・ボタン1つ）。入力は消さない */
export function ErrorNotice({
  error,
  place,
  onAction,
  hideAction = false,
  className,
}: {
  error: unknown;
  place: ErrorPlace;
  onAction: (action: ErrorAction) => void;
  /** 文言だけを出し、ボタンを出さない（ほかの場所に、代わりの操作があるとき） */
  hideAction?: boolean;
  className?: string;
}) {
  const described = describeError(error, place);
  if (!described) return null;
  const label = hideAction ? null : actionLabel(described.action, error);

  return (
    <div role="alert" className={cn("flex items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3", className)}>
      <PixelPerson id={PROTAGONIST_SPRITE_ID} mood="troubled" scale={2} className="shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="text-sm leading-relaxed text-foreground">{described.message}</p>
        {label && (
          <Button variant="outline" size="sm" className="self-start font-dot" onClick={() => onAction(described.action)}>
            {label}
          </Button>
        )}
      </div>
    </div>
  );
}
