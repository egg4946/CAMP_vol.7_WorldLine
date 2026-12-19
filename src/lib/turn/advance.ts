/**
 * ターンを進める状態（設計書 7.2）。ストリームのイベントを画面の状態に変え、
 * REQUEST_IN_PROGRESS のときだけ、待ってから同じ入力一式で自動で送り直す。
 */
import type { OutcomeLevel } from "@/lib/engine/schema";
import { ApiClientError } from "@/lib/api/client";
import { ConsentMissingError } from "@/lib/errors/consent-missing";
import type { TurnStreamEvent, WorldNode } from "@/lib/screen-api";
import { toAdvanceInput, type PendingAdvance } from "./pending";

export const IN_PROGRESS_RETRY_LIMIT = 5;
export const IN_PROGRESS_RETRY_DELAY_MS = 2500;

export type AdvanceView = {
  phase: "idle" | "running" | "failed" | "done";
  queuedPosition: number | null;
  outcome: { summary: string; level: OutcomeLevel } | null;
  eventTitle: string | null;
  text: string;
  /** 物語が流れている途中（まだ確定していない） */
  tentative: boolean;
  error: unknown | null;
  node: WorldNode | null;
};

type StreamErrorBody = Extract<TurnStreamEvent, { type: "error" }>["error"];

/** ストリームの error イベントを、コードを保ったまま ApiClientError にする */
export function streamErrorToClientError(body: StreamErrorBody): ApiClientError {
  return new ApiClientError(body.code, body.message, null);
}

export function initialView(): AdvanceView {
  return { phase: "idle", queuedPosition: null, outcome: null, eventTitle: null, text: "", tentative: false, error: null, node: null };
}

/** 失敗したら、途中まで流れた物語と結果を消す（保存されていないし、やり直すと違う物語になる） */
export function failView(view: AdvanceView, error: unknown): AdvanceView {
  return { ...view, phase: "failed", queuedPosition: null, outcome: null, eventTitle: null, text: "", tentative: false, error };
}

export function applyEvent(view: AdvanceView, event: TurnStreamEvent): AdvanceView {
  switch (event.type) {
    case "queued":
      return { ...view, phase: "running", queuedPosition: event.position };
    case "simulating":
      return { ...view, phase: "running", queuedPosition: null };
    case "action_resolved":
      return { ...view, phase: "running", outcome: event.action };
    case "event_selected":
      return { ...view, phase: "running", eventTitle: event.event.title };
    case "narrative_delta":
      return { ...view, phase: "running", text: view.text + event.text, tentative: true };
    case "done":
      return { ...view, phase: "done", queuedPosition: null, tentative: false, node: event.node };
    case "error":
      return failView(view, streamErrorToClientError(event.error));
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

type StreamInput = ReturnType<typeof toAdvanceInput>;

export async function runAdvance(
  p: PendingAdvance,
  deps: {
    stream: (input: StreamInput, signal?: AbortSignal) => AsyncIterable<TurnStreamEvent>;
    sleep(ms: number): Promise<void>;
    /** 自動の送り直しの直前に、同意の記録を読み直す（画面は hasConsent(localStore()) を渡す） */
    canSend(): boolean;
    onView(v: AdvanceView): void;
    signal?: AbortSignal;
  },
): Promise<AdvanceView> {
  let retries = 0;
  for (;;) {
    // 同意を確かめている間などに画面を離れていたら、画面を「進めている」に戻さずに止める
    deps.signal?.throwIfAborted();
    let view: AdvanceView = { ...initialView(), phase: "running" };
    deps.onView(view);
    try {
      for await (const event of deps.stream(toAdvanceInput(p), deps.signal)) {
        view = applyEvent(view, event);
        deps.onView(view);
        if (event.type === "done" || event.type === "error") return view;
      }
      // 終端のイベントが無いまま終わった（streamApi はふつう STREAM_INTERRUPTED を投げる）
      view = failView(view, new ApiClientError("STREAM_INTERRUPTED", "通信が途切れました", null));
      deps.onView(view);
      return view;
    } catch (error) {
      if (isAbortError(error)) throw error;
      const inProgress = error instanceof ApiClientError && error.code === "REQUEST_IN_PROGRESS";
      if (!inProgress || retries >= IN_PROGRESS_RETRY_LIMIT) {
        view = failView(view, error);
        deps.onView(view);
        return view;
      }
      retries += 1;
      await deps.sleep(IN_PROGRESS_RETRY_DELAY_MS);
      // 待っている間に画面を離れたら、同意を見ずに止める
      deps.signal?.throwIfAborted();
      if (!deps.canSend()) {
        view = failView(view, new ConsentMissingError());
        deps.onView(view);
        return view;
      }
    }
  }
}
