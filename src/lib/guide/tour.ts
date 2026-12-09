/**
 * ターン画面のツアー（設計書 2026-12-09 5.7・5.8）：段の順番・指すものの選び方・見た印・吹き出しの位置。
 * DOM には触れない純粋な関数にして、画面の部品（TourOverlay）から使う。
 */
import { localStore, type KeyValueStore } from "@/lib/browser-storage";

export type TourStepId = "story" | "time" | "choices" | "stats" | "tree";
export type TourLayout = "desktop" | "mobile";

export const TOUR_STEPS: readonly TourStepId[] = ["story", "time", "choices", "stats", "tree"];

/** 段が指す部品の目印（data-tour の値）。数値と分岐の木は、PC とスマホで置き場所が違う */
export function resolveTourTarget(step: TourStepId, layout: TourLayout): string {
  if (step === "stats") return layout === "desktop" ? "stats-panel" : "stats-line";
  if (step === "tree") return layout === "desktop" ? "tree-panel" : "tree-dock";
  return step;
}

/** 指すものが画面にある段だけを、順番を保って返す */
export function availableTourSteps(layout: TourLayout, exists: (target: string) => boolean): TourStepId[] {
  return TOUR_STEPS.filter((step) => exists(resolveTourTarget(step, layout)));
}

export const TOUR_SEEN_KEY = "wl.tutorial.turnTour";

/** 見た印があるか。器を取り出すところから例外を握りつぶし、読めなければ見ていない扱い */
export function hasSeenTour(getStore: () => KeyValueStore = localStore): boolean {
  try {
    return getStore().get(TOUR_SEEN_KEY) === "seen";
  } catch {
    return false;
  }
}

/** 見た印を保存する。保存できなくても何もしない（ツアーは閉じられる） */
export function markTourSeen(getStore: () => KeyValueStore = localStore): void {
  try {
    getStore().set(TOUR_SEEN_KEY, "seen");
  } catch {
    // 保存できない環境（プライベートモードなど）：次もツアーが出るだけ
  }
}

export type Rect = { top: number; left: number; width: number; height: number };

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

/**
 * 吹き出しの位置。指すものの下に置き、入らなければ上に置く。
 * どちらにも入らなければ（長い物語など）、指すものの見えている部分を基準に画面の中へ収める。
 */
export function placeBubble(input: {
  target: Rect;
  viewport: { width: number; height: number };
  bubble: { width: number; height: number };
  margin: number;
}): { top: number; left: number; side: "below" | "above" | "inside" } {
  const { target, viewport, bubble, margin } = input;
  // 見えている部分（画面の範囲に収める）。指すものが完全に画面外へ出ても、吹き出しと閉じる操作は画面の中に残す
  const visTop = clamp(target.top, 0, viewport.height);
  const visBottom = clamp(target.top + target.height, 0, viewport.height);
  const left = clamp(target.left, margin, viewport.width - margin - bubble.width);

  if (visBottom + margin + bubble.height <= viewport.height - margin) return { top: visBottom + margin, left, side: "below" };
  if (visTop - margin - bubble.height >= margin) return { top: visTop - margin - bubble.height, left, side: "above" };
  const top = clamp(visBottom - margin - bubble.height, margin, viewport.height - margin - bubble.height);
  return { top, left, side: "inside" };
}
