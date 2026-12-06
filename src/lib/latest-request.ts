/**
 * 画面の中で、最新の1件だけを生かす呼び出し（AIの推測・提案など、遅い呼び出し向け）。
 * 新しく始めるか、画面を離れる（abort）と、前の呼び出しを止める。
 * 画面は、返ってきたときに signal が止まっていれば結果を反映しない。
 */
export function createLatestRequest() {
  let current: AbortController | null = null;
  return {
    /** 新しい呼び出しを始める。前の呼び出しは止める */
    start(): AbortSignal {
      current?.abort();
      current = new AbortController();
      return current.signal;
    },
    /** 画面を離れるときに呼ぶ */
    abort(): void {
      current?.abort();
      current = null;
    },
  };
}
