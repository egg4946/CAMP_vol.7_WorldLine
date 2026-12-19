"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { WorldNodeSummary } from "@/lib/screen-api";
import { branchView, buildTreeLayout, latestNodeIdOf, type TreePoint } from "@/lib/turn/tree";
import { cn } from "@/lib/utils";

// 点と間隔は大きめにし、点の上にターン番号を出す（設計書 2026-12-19 試遊の修正 7）
const BASE_CELL_X = 48;
const BASE_CELL_Y = 34;
const BASE_PAD = 16;
const BASE_DOT = 10;
/** 点の上のターン番号の分だけ、上に足す余白（線は点から下と右にしか伸びないので、上なら線と重ならない） */
const BASE_LABEL_SPACE = 12;

/** マウスが使えるか（画面幅ではなく hover で分ける。設計書 7.3） */
function useCanHover(): boolean {
  const [canHover, setCanHover] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(hover: hover)");
    const update = () => setCanHover(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return canHover;
}

/** 「大きく見る」で開く木の倍率（設計書 2026-12-19 試遊2回目 12） */
const LARGE_SCALE = 1.6;

/**
 * 分岐の木（点と線は SVG）。PC は乗せると説明・押すと移動、スマホは選んでから「このターンを開く」。
 * expandable なら「大きく見る」で、同じ木を大きくしたダイアログを開く（ダイアログの中は木と説明だけ。一覧は出さない）
 */
export function BranchTree({
  nodes,
  currentId,
  onOpen,
  scale = 1,
  expandable = true,
}: {
  nodes: WorldNodeSummary[];
  currentId: string;
  onOpen: (nodeId: string) => void;
  scale?: number;
  expandable?: boolean;
}) {
  const canHover = useCanHover();
  const [focusId, setFocusId] = useState<string | null>(null);
  const [large, setLarge] = useState(false);
  if (nodes.length === 0) return null;

  const CELL_X = BASE_CELL_X * scale;
  const CELL_Y = BASE_CELL_Y * scale;
  const PAD = BASE_PAD * scale;
  const DOT = BASE_DOT * scale;
  const LABEL_SPACE = BASE_LABEL_SPACE * scale;
  const HIT = 12 * scale;

  const layout = buildTreeLayout(nodes);
  const latestId = latestNodeIdOf(nodes);
  const pos = new Map(layout.points.map((p) => [p.id, { cx: PAD + p.x * CELL_X, cy: PAD + LABEL_SPACE + p.y * CELL_Y }]));
  const width = PAD * 2 + (layout.width - 1) * CELL_X;
  const height = PAD * 2 + (layout.height - 1) * CELL_Y + LABEL_SPACE;
  const focused = layout.points.find((p) => p.id === focusId) ?? null;
  const turnOf = new Map(nodes.map((n) => [n.id, n.turn]));
  const view = branchView(currentId, nodes);
  const onLine = new Set(view.line);
  const pointOf = new Map(layout.points.map((p) => [p.id, p]));

  return (
    <div className="flex flex-col gap-3">
      {expandable && (
        <div className="-mb-1 flex justify-end">
          <Button size="sm" variant="outline" className="font-dot" onClick={() => setLarge(true)}>
            大きく見る
          </Button>
        </div>
      )}
      <div className={cn("overflow-x-auto rounded-md border border-border bg-background/40", !expandable && "max-h-[65vh] overflow-y-auto")}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} shapeRendering="crispEdges" role="group" aria-label="分岐の木">
          {layout.edges.map(({ from, to }) => {
            const a = pos.get(from);
            const b = pos.get(to);
            if (!a || !b) return null;
            // 下へ降りてから横へ（ドット風の折れ線）
            return (
              <polyline
                key={`${from}-${to}`}
                points={`${a.cx},${a.cy} ${a.cx},${b.cy} ${b.cx},${b.cy}`}
                fill="none"
                // いまの世界線は明るく、ほかの枝は控えめに
                stroke={onLine.has(from) && onLine.has(to) ? "var(--primary)" : "var(--muted-foreground)"}
                strokeOpacity={onLine.has(from) && onLine.has(to) ? 1 : 0.5}
                strokeWidth={2 * scale}
              />
            );
          })}
          {layout.points.map((p) => {
            const c = pos.get(p.id);
            if (!c) return null;
            const isCurrent = p.id === currentId;
            const isFocused = p.id === focusId;
            return (
              <g
                key={p.id}
                role="button"
                tabIndex={0}
                aria-label={`ターン${turnOf.get(p.id)}：${p.label}（${p.date}）${p.fork ? "・ここで分かれた" : ""}`}
                className="cursor-pointer outline-none"
                onMouseEnter={() => canHover && setFocusId(p.id)}
                onMouseLeave={() => canHover && setFocusId(null)}
                onFocus={() => setFocusId(p.id)}
                onClick={() => (canHover ? onOpen(p.id) : setFocusId(p.id))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpen(p.id);
                  }
                }}
              >
                {/* 押しやすいように透明の広い当たり */}
                <rect x={c.cx - HIT} y={c.cy - HIT} width={HIT * 2} height={HIT * 2} fill="transparent" />
                {isCurrent && (
                  <rect x={c.cx - DOT} y={c.cy - DOT} width={DOT * 2} height={DOT * 2} fill="var(--primary)" opacity={0.3} />
                )}
                {/* 分かれ目は外枠の四角で囲む */}
                {p.fork && (
                  <rect x={c.cx - DOT + 1} y={c.cy - DOT + 1} width={DOT * 2 - 2} height={DOT * 2 - 2} fill="none" stroke="var(--accent)" strokeWidth={2} />
                )}
                <rect
                  x={c.cx - DOT / 2}
                  y={c.cy - DOT / 2}
                  width={DOT}
                  height={DOT}
                  fill={isCurrent ? "var(--primary)" : p.id === latestId ? "var(--accent)" : "var(--foreground)"}
                  stroke={isFocused ? "var(--accent)" : "none"}
                  strokeWidth={2}
                />
                <text
                  x={c.cx}
                  y={c.cy - DOT - 2}
                  textAnchor="middle"
                  fontSize={9 * scale}
                  className="font-dot"
                  fill={isCurrent ? "var(--primary)" : "var(--muted-foreground)"}
                  aria-hidden
                >
                  {turnOf.get(p.id)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {layout.points.some((p) => p.fork) && (
        <p className="text-[11px] text-muted-foreground">
          <span className="text-accent">□</span> で囲んだ点から、世界線が分かれています
        </p>
      )}

      {focused && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 px-3 py-2 text-sm" aria-live="polite">
          <span className="font-dot">ターン{turnOf.get(focused.id)}</span>
          <span className="text-muted-foreground">{focused.date}</span>
          {!canHover && (
            <Button size="sm" className="ml-auto font-dot" onClick={() => onOpen(focused.id)}>
              このターンを開く
            </Button>
          )}
          {/* 狭い欄でも説明を切らないように、説明は1行を使う */}
          <span className="basis-full break-words">{focused.label}</span>
        </div>
      )}

      {expandable && (
        <Dialog open={large} onOpenChange={setLarge}>
          <DialogContent className="max-w-[min(64rem,calc(100%-2rem))]">
            <DialogHeader>
              <DialogTitle className="font-dot">分岐の木</DialogTitle>
              <DialogDescription>点を選ぶと、そのターンを開けます。</DialogDescription>
            </DialogHeader>
            <BranchTree
              nodes={nodes}
              currentId={currentId}
              scale={LARGE_SCALE}
              expandable={false}
              onOpen={(id) => {
                setLarge(false);
                onOpen(id);
              }}
            />
          </DialogContent>
        </Dialog>
      )}

      {/* 一覧は、いまの世界線（古い順）と、ほかの枝の先端に分ける（別々の枝のターンを1列に混ぜない）。大きく見るダイアログの中では出さない */}
      {expandable && (
        <div className="flex flex-col gap-1">
          <p className="font-dot text-xs text-primary">いまの世界線</p>
          <ol className="flex flex-col gap-1">
            {view.line.map((id) => (
              <li key={id}>
                <NodeButton
                  turn={turnOf.get(id) ?? 0}
                  point={pointOf.get(id)}
                  current={id === currentId}
                  latest={id === latestId}
                  onOpen={() => onOpen(id)}
                />
              </li>
            ))}
          </ol>
        </div>
      )}

      {expandable && view.others.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="font-dot text-xs text-muted-foreground">ほかの枝の先</p>
          <ol className="flex flex-col gap-1">
            {view.others.map(({ tipId, fromTurn }) => (
              <li key={tipId}>
                <NodeButton
                  turn={turnOf.get(tipId) ?? 0}
                  point={pointOf.get(tipId)}
                  current={false}
                  latest={tipId === latestId}
                  note={`ターン${fromTurn}から分かれた`}
                  onOpen={() => onOpen(tipId)}
                />
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/** 一覧の1行（ターン・日付・説明と印）。日付に年が入って長いので、説明は2段目にする（細い欄でも説明と印が切れないように） */
function NodeButton({
  turn,
  point,
  current,
  latest,
  note,
  onOpen,
}: {
  turn: number;
  point: TreePoint | undefined;
  current: boolean;
  latest: boolean;
  note?: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn("flex w-full flex-wrap items-center gap-x-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted/50", current && "bg-primary/10")}
    >
      <span className="w-14 shrink-0 font-dot">ターン{turn}</span>
      <span className="shrink-0 text-xs text-muted-foreground">{point?.date}</span>
      <span className="basis-full" aria-hidden />
      <span className="min-w-0 flex-1 break-words pl-16">{point?.label}</span>
      {current && <span className="shrink-0 font-dot text-xs text-primary">いま</span>}
      {latest && <span className="shrink-0 font-dot text-xs text-accent">最新</span>}
      {note && <span className="basis-full pl-16 text-[11px] text-muted-foreground">{note}</span>}
    </button>
  );
}
