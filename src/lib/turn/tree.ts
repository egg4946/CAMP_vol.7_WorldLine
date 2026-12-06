/**
 * 分岐の木（設計書 7.3）。nodes（parentId と turn）から点の座標を組む。横がターン、枝ごとに段を下げる。
 */
import type { WorldNodeSummary } from "@/lib/screen-api";
import { formatGameDay } from "@/lib/pixel/game-date";

export type TreePoint = { id: string; x: number; y: number; label: string; date: string };
export type TreeLayout = { points: TreePoint[]; edges: { from: string; to: string }[]; width: number; height: number };

/** 世界線全体で最後に作られたターン（createdAt が最大。同じなら配列の後ろ） */
export function latestNodeIdOf(nodes: WorldNodeSummary[]): string {
  let latest = nodes[0];
  for (const n of nodes) {
    if (Date.parse(n.createdAt) >= Date.parse(latest.createdAt)) latest = n;
  }
  return latest.id;
}

export function labelOf(node: WorldNodeSummary): string {
  if (node.eventTitle) return node.eventTitle;
  if (node.choiceTaken?.type === "choice") return node.choiceTaken.label;
  if (node.choiceTaken?.type === "free_text") return node.choiceTaken.text;
  return "はじまり";
}

function byCreatedAt(nodes: WorldNodeSummary[]): WorldNodeSummary[] {
  // 同じ時刻なら配列の順（sort は安定）
  return [...nodes].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}

export function buildTreeLayout(nodes: WorldNodeSummary[]): TreeLayout {
  const ids = new Set(nodes.map((n) => n.id));
  const children = new Map<string, WorldNodeSummary[]>();
  const roots: WorldNodeSummary[] = [];
  for (const n of byCreatedAt(nodes)) {
    if (n.parentId !== null && ids.has(n.parentId)) {
      children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
    } else {
      roots.push(n);
    }
  }

  const points: TreePoint[] = [];
  const edges: TreeLayout["edges"] = [];
  let nextRow = 0;
  // 最初の子は親と同じ段、2番目以降は新しい段（下の段は前の枝と重ならない）
  const place = (node: WorldNodeSummary, row: number) => {
    points.push({ id: node.id, x: node.turn, y: row, label: labelOf(node), date: formatGameDay(node.currentDate) });
    (children.get(node.id) ?? []).forEach((child, i) => {
      edges.push({ from: node.id, to: child.id });
      place(child, i === 0 ? row : nextRow++);
    });
  };
  for (const root of roots) place(root, nextRow++);

  const order = new Map(nodes.map((n, i) => [n.id, i]));
  points.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return {
    points,
    edges,
    width: Math.max(0, ...points.map((p) => p.x)) + 1,
    height: nextRow,
  };
}

/** 最新でないターンを見ているときの帯（子があれば分かれ目、無ければ別の枝の先） */
export function bannerFor(currentId: string, nodes: WorldNodeSummary[]): null | "branch_point" | "other_tip" {
  if (nodes.length === 0 || latestNodeIdOf(nodes) === currentId) return null;
  return nodes.some((n) => n.parentId === currentId) ? "branch_point" : "other_tip";
}
