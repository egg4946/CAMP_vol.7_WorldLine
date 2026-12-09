import type { ReactNode } from "react";
import { PixelPerson } from "@/components/pixel/pixel-person";
import { PROTAGONIST_SPRITE_ID } from "@/lib/pixel/sprite";
import { cn } from "@/lib/utils";

/** 案内役（主人公のドット絵）と吹き出し（設計書 2026-12-09 5.1）。毎回出し、閉じるボタンは付けない */
export function GuideNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <PixelPerson id={PROTAGONIST_SPRITE_ID} scale={2} className="mt-1 shrink-0" />
      <div className="relative min-w-0 flex-1 rounded-lg border border-border bg-card p-3 text-sm leading-relaxed">
        {/* 吹き出しのしっぽ（左向き） */}
        <span
          aria-hidden
          className="absolute top-4 -left-[7px] size-3 rotate-45 border-b border-l border-border bg-card"
        />
        <div className="relative">{children}</div>
      </div>
    </div>
  );
}
