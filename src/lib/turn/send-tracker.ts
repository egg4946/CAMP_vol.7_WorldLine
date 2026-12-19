/**
 * ターンを送り始めてから、進み始める（view が running になる）までの「送っている」状態（設計書 2026-12-19 試遊2回目 1）。
 * 同意の確認のあいだも「まだ届いていません」を出さず、選択肢を押せなくするために使う。
 * 送るたびに番号を振り、終わったときは自分の番号が今の番号と同じときだけ解除する（古い送信の終わりが、新しい送信の表示を解除しない）。
 */
import type { AdvanceView } from "./advance";

export type SendTracker = {
  /** 送り始める。今の送信の番号を返す */
  start(): number;
  /** 送信が終わった。id が今の送信なら解除して true */
  finish(id: number): boolean;
  /** 送っていない状態に戻す（ターンを読み直すとき） */
  reset(): void;
  readonly current: number | null;
};

export function createSendTracker(): SendTracker {
  let next = 1;
  let current: number | null = null;
  return {
    start() {
      current = next++;
      return current;
    },
    finish(id) {
      if (current !== id) return false;
      current = null;
      return true;
    },
    reset() {
      current = null;
    },
    get current() {
      return current;
    },
  };
}

/** 「前に選んだ行動の結果が、まだ届いていません」を出すか */
export function showPendingNotice(input: { pending: boolean; phase: AdvanceView["phase"]; sending: boolean }): boolean {
  return input.pending && input.phase === "idle" && !input.sending;
}
