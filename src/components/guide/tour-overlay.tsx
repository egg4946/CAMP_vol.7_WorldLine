"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { TOUR_LABELS, TOUR_TEXT } from "@/lib/copy";
import {
  availableTourSteps,
  markTourSeen,
  placeBubble,
  resolveTourTarget,
  TOUR_STEPS,
  type Rect,
  type TourLayout,
  type TourStepId,
} from "@/lib/guide/tour";

const MARGIN = 12;
/** 指す部分の枠を、指すものより少し大きくする */
const PAD = 6;

const DESKTOP_QUERY = "(min-width: 768px)";
const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeMedia(query: string) {
  return (onChange: () => void) => {
    const media = window.matchMedia(query);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  };
}
const subscribeDesktop = subscribeMedia(DESKTOP_QUERY);

/** 今のターン画面（root）の中で、表示されている目印を探す。Next.js は離れたページの DOM を隠して残すので、document 全体からは探さない */
function findTarget(root: HTMLElement, target: string): HTMLElement | null {
  const found = [...root.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`)];
  return found.find((el) => el.getClientRects().length > 0) ?? null;
}

type Placement = { target: Rect; bubble: { top: number; left: number } };

/**
 * ターン画面のツアー（設計書 2026-12-09 5.7）。周りを暗くして1つずつ指し、吹き出しで説明する。
 * 暗い所・指す部分のどちらを押しても次へ進み、背後には届かない。Esc は「とばす」と同じ
 */
export function TourOverlay({ root, onClose }: { root: HTMLElement; onClose: () => void }) {
  const layout: TourLayout = useSyncExternalStore(
    subscribeDesktop,
    () => (window.matchMedia(DESKTOP_QUERY).matches ? "desktop" : "mobile"),
    () => "desktop",
  );
  const steps = useMemo(() => availableTourSteps(layout, (t) => findTarget(root, t) !== null), [layout, root]);
  const [stepId, setStepId] = useState<TourStepId>(TOUR_STEPS[0]);
  // 幅が変わって今の段が無くなったら、順番で次にある段へ
  const order = TOUR_STEPS.indexOf(stepId);
  const at = steps.findIndex((s) => TOUR_STEPS.indexOf(s) >= order);
  const index = at === -1 ? steps.length - 1 : at;
  const step = steps[index];
  const last = index === steps.length - 1;

  const [placement, setPlacement] = useState<Placement | null>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  const finish = useCallback(() => {
    markTourSeen();
    onClose();
  }, [onClose]);

  const next = useCallback(() => {
    if (last) finish();
    else setStepId(steps[index + 1]);
  }, [finish, index, last, steps]);

  // 指すものが1つも無い：何も出さずに終える
  useEffect(() => {
    if (steps.length === 0) finish();
  }, [finish, steps.length]);

  // 段が変わったら、指すものを画面に入れて測る。スクロールと画面の大きさの変化でも測り直す
  useEffect(() => {
    if (!step) return;
    const target = findTarget(root, resolveTourTarget(step, layout));
    if (!target) return;
    const reduce = window.matchMedia(REDUCE_QUERY).matches;
    const tall = target.getBoundingClientRect().height > window.innerHeight - 2 * MARGIN;
    target.scrollIntoView({ block: tall ? "start" : "center", behavior: reduce ? "instant" : "smooth" });

    // 測る：スクロール・画面の大きさ・吹き出しの大きさが変わるたびに、その場で測り直す（描画の合間を待たない）
    const measure = () => {
      const r = target.getBoundingClientRect();
      const box = bubbleRef.current?.getBoundingClientRect();
      const rect: Rect = { top: r.top - PAD, left: r.left - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD };
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const bubble = { width: box?.width ?? 320, height: box?.height ?? 140 };
      const placed = placeBubble({ target: rect, viewport, bubble, margin: MARGIN });
      setPlacement({ target: rect, bubble: { top: placed.top, left: placed.left } });
    };
    queueMicrotask(measure);
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("scrollend", measure);
    window.addEventListener("resize", measure);
    const observer = new ResizeObserver(measure);
    if (bubbleRef.current) observer.observe(bubbleRef.current);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", measure);
      window.removeEventListener("scrollend", measure);
      window.removeEventListener("resize", measure);
    };
  }, [layout, root, step]);

  // 段が変わったら「次へ」にフォーカスする（位置が決まるまで吹き出しは隠れていてフォーカスできないので、置けてから）
  const placed = placement !== null;
  useEffect(() => {
    if (placed) nextRef.current?.focus({ preventScroll: true });
  }, [placed, step]);

  // Esc は「とばす」と同じ
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finish();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [finish]);

  // Tab と Shift+Tab は、吹き出しのボタンの間だけを回る
  const trapTab = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const buttons = [...(bubbleRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    if (buttons.length === 0) return;
    e.preventDefault();
    const now = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const move = e.shiftKey ? -1 : 1;
    buttons[(now + move + buttons.length) % buttons.length].focus();
  };

  if (!step) return null;

  return createPortal(
    <div className="fixed inset-0 z-50">
      {/* 全面の透明な層：押すと次へ。背後のページには届かない */}
      <div className="absolute inset-0" onClick={next} aria-hidden />
      {placement && (
        <div
          aria-hidden
          className="pointer-events-none absolute rounded-lg border-2 border-accent"
          style={{
            top: placement.target.top,
            left: placement.target.left,
            width: placement.target.width,
            height: placement.target.height,
            boxShadow: "0 0 0 9999px rgb(0 0 0 / 0.6)",
          }}
        />
      )}
      <div
        ref={bubbleRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-text"
        onKeyDown={trapTab}
        className="absolute flex w-[min(320px,calc(100vw-24px))] flex-col gap-3 rounded-lg border border-accent/60 bg-card p-4 shadow-wl-glow"
        style={placement ? { top: placement.bubble.top, left: placement.bubble.left } : { top: MARGIN, left: MARGIN, visibility: "hidden" }}
      >
        <p className="font-dot text-xs text-accent">
          {index + 1} / {steps.length}
        </p>
        <p id="tour-text" aria-live="polite" className="leading-relaxed">
          {TOUR_TEXT[step]}
        </p>
        <div className="flex items-center justify-end gap-2">
          {!last && (
            <Button variant="ghost" size="sm" className="font-dot" onClick={finish}>
              {TOUR_LABELS.skip}
            </Button>
          )}
          <Button ref={nextRef} size="sm" className="font-dot" onClick={next}>
            {last ? TOUR_LABELS.done : TOUR_LABELS.next}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
