"use client";
import { useRef, useState } from "react";
import type { z } from "zod";
import { PixelPerson } from "@/components/pixel/pixel-person";
import type { PublicWorldState } from "@/contracts/schemas";
import { TRUST_HELP } from "@/lib/copy";
import { latestRelationshipChangeOf, relationshipNoteOf } from "@/lib/turn/character-note";
import { trustCommentOf } from "@/lib/turn/trust-comment";
import { cn } from "@/lib/utils";

type State = z.infer<typeof PublicWorldState>;

/**
 * 右：登場人物（ドット絵・名前・役割・信頼・関係）。身近な人から作った人物に印。
 * 人物の行にカーソルを合わせる・タップする・キーボードで Enter かスペースを押すと、その人のひとこと（その人から見たあなた）を出す
 */
export function CharactersPanel({ characters, trustDeltas = null }: { characters: State["characters"]; trustDeltas?: Record<string, number> | null }) {
  const [openId, setOpenId] = useState<string | null>(null);
  /** 最後に押した指・マウスの種類（click にはこれが無いので、pointerdown で覚える） */
  const pointerType = useRef<string | null>(null);
  if (characters.length === 0) return <p className="text-sm text-muted-foreground">まだ登場人物はいません。</p>;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[11px] leading-snug text-muted-foreground">{TRUST_HELP}</p>
      <ul className="flex flex-col gap-1">
        {characters.map((c) => {
          const note = relationshipNoteOf(c);
          const recent = latestRelationshipChangeOf(c);
          const delta = trustDeltas?.[c.id] ?? 0;
          const open = openId === c.id;
          const comment = open ? trustCommentOf(c) : null;
          return (
            <li key={c.id}>
              {/* 中に段落があるので <button> ではなく、押せる行にする（Enter・スペースでも開閉） */}
              <div
                role="button"
                tabIndex={0}
                aria-expanded={open}
                className="flex w-full cursor-pointer gap-3 rounded-sm p-1 text-left hover:bg-secondary/40 focus-visible:bg-secondary/40 focus-visible:outline-none"
                // マウスは合わせている間だけ開く。タップは押すたびに開閉する
                // （タップでも mouseenter・focus が click の前に来るので、それで開いてから click で閉じないように分ける）
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") setOpenId(c.id);
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType === "mouse") setOpenId((id) => (id === c.id ? null : id));
                }}
                onPointerDown={(e) => {
                  pointerType.current = e.pointerType;
                }}
                onBlur={() => setOpenId((id) => (id === c.id ? null : id))}
                onClick={() => {
                  if (pointerType.current === "mouse") return;
                  setOpenId((id) => (id === c.id ? null : c.id));
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  setOpenId((id) => (id === c.id ? null : c.id));
                }}
              >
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
                  {/* 関係の説明が古くなっても今の様子が分かるように、最近の変化はいつも添える */}
                  {recent !== null && <p className="wrap-anywhere text-xs leading-relaxed text-muted-foreground">最近：{recent}</p>}
                  {comment !== null && (
                    // その人から見たあなた（信頼の段階の決まり文句。最近の変化は上にいつも出している）
                    <span className="mt-1 flex flex-col gap-0.5 rounded-sm border border-accent/40 bg-background/80 px-2 py-1.5 text-xs leading-relaxed">
                      <span className="wrap-anywhere">「{comment.line}」</span>
                    </span>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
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
