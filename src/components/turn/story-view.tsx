import { splitParagraphs } from "@/lib/engine/tidy";
import { cn } from "@/lib/utils";

/** 物語の本文（行間を広く、少し落とした白）。未確定のあいだは小さな印を出す */
export function StoryView({ text, tentative = false, className }: { text: string; tentative?: boolean; className?: string }) {
  // 段落の区切りは保存の前の整形と同じ（CRLF・空白だけの行も空行として扱う）
  const paragraphs = splitParagraphs(text);
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {tentative && <span className="self-start rounded-sm border border-border px-1.5 py-0.5 font-dot text-[10px] text-muted-foreground">未確定</span>}
      {paragraphs.map((p, i) => (
        <p key={i} className="whitespace-pre-wrap leading-[1.95] text-foreground/90">
          {p}
        </p>
      ))}
    </div>
  );
}
