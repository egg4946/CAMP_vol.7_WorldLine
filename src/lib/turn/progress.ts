/** ターンを進めているあいだに出す文（ストリームの段階ごと） */
import type { AdvanceView } from "./advance";

export function progressMessage(view: Pick<AdvanceView, "queuedPosition" | "outcome" | "text">): string {
  // position は「前に待っている数+1」。「あと0人」にならないよう、そのまま出す
  if (view.queuedPosition !== null) return `順番を待っています（あと${view.queuedPosition}人）`;
  if (view.outcome === null) return "あなたの行動を、世界に反映しています…";
  if (view.text === "") return "この先に起きることを考えています…";
  return "物語を書いています…";
}
