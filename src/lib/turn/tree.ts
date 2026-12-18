/**
 * 分岐の木（設計書 7.3）。nodes（parentId と turn）から点の座標を組む。横がターン、枝ごとに段を下げる。
 */
import type { WorldNodeSummary } from "@/lib/screen-api";
import { formatGameDay } from "@/lib/pixel/game-date";

/** fork は、子が2つ以上ある点（そこから世界線が分かれた） */
export type TreePoint = { id: string; x: number; y: number; label: string; date: string; fork: boolean };
export type TreeLayout = { points: TreePoint[]; edges: { from: string; to: string }[]; width: number; height: number };

/** 世界線全体で最後に作られたターン（createdAt が最大。同じなら配列の後ろ） */
export function latestNodeIdOf(nodes: WorldNodeSummary[]): string {
  let latest = nodes[0];
  for (const n of nodes) {
    if (Date.parse(n.createdAt) >= Date.parse(latest.createdAt)) latest = n;
  }
  return latest.id;
}

/** 木の説明：自分の行動（選択肢の文・自分で書いた文）を先に。行動が無ければ出来事のタイトル、どちらも無ければ「はじまり」（設計書 2026-12-19 試遊の修正 6） */
export function labelOf(node: WorldNodeSummary): string {
  if (node.choiceTaken?.type === "choice") return node.choiceTaken.label;
  if (node.choiceTaken?.type === "free_text") return node.choiceTaken.text;
  if (node.eventTitle) return node.eventTitle;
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
    points.push({
      id: node.id,
      x: node.turn,
      y: row,
      label: labelOf(node),
      date: formatGameDay(node.currentDate),
      fork: (children.get(node.id)?.length ?? 0) >= 2,
    });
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

export type BranchView = {
  /** いまの世界線：最初のターンから、いまのターンを通って先端までのID（古い順） */
  line: string[];
  /** ほかの枝の先端と、いまの世界線から分かれたターン（新しく作った順） */
  others: { tipId: string; fromTurn: number }[];
};

/**
 * 分岐の木の一覧を、いまの世界線とほかの枝に分ける。
 * いまのターンの先に枝があれば、いちばん新しく作った先端までをいまの世界線にする（直前まで遊んでいた枝のことが多い）
 */
export function branchView(currentId: string, nodes: WorldNodeSummary[]): BranchView {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string, WorldNodeSummary[]>();
  for (const n of nodes) {
    if (n.parentId !== null && byId.has(n.parentId)) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
  }
  const created = (n: WorldNodeSummary) => Date.parse(n.createdAt);

  // いまのターンから根までさかのぼる
  const up: string[] = [];
  for (let n = byId.get(currentId); n; n = n.parentId === null ? undefined : byId.get(n.parentId)) up.unshift(n.id);

  // いまのターンの先で、いちばん新しく作った先端（同じ時刻なら配列の後ろ）
  const leaves = (id: string): WorldNodeSummary[] => {
    const kids = children.get(id) ?? [];
    const self = byId.get(id);
    if (kids.length === 0) return self ? [self] : [];
    return kids.flatMap((k) => leaves(k.id));
  };
  const tips = leaves(currentId);
  let tip: WorldNodeSummary | undefined = tips[0];
  for (const t of tips) if (tip === undefined || created(t) >= created(tip)) tip = t;
  const down: string[] = [];
  for (let n: WorldNodeSummary | undefined = tip; n && n.id !== currentId; n = n.parentId === null ? undefined : byId.get(n.parentId)) down.unshift(n.id);

  const line = [...up, ...down];
  const onLine = new Set(line);

  // ほかの先端：分かれ目は、先端からさかのぼって最初に出会う、いまの世界線のターン
  const others = nodes
    .filter((n) => !onLine.has(n.id) && (children.get(n.id) ?? []).length === 0)
    .map((n) => {
      let p = n.parentId === null ? undefined : byId.get(n.parentId);
      while (p && !onLine.has(p.id)) p = p.parentId === null ? undefined : byId.get(p.parentId);
      return { tip: n, fromTurn: p?.turn ?? 0 };
    })
    .sort((a, b) => created(b.tip) - created(a.tip));
  return { line, others: others.map((o) => ({ tipId: o.tip.id, fromTurn: o.fromTurn })) };
}
