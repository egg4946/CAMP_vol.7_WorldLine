/**
 * タイトルに並べる「もしも」を、候補から重ならずに選ぶ（Fisher–Yates のシャッフルの先頭）。
 * 画面は事前レンダリングされるので、ブラウザで画面が開いたあとに呼ぶ（サーバーで選ぶとビルド時の並びで固まる）
 */
export function pickPremises(pool: readonly string[], count: number, random: () => number = Math.random): string[] {
  const items = [...pool];
  const n = Math.min(count, items.length);
  for (let i = 0; i < n; i++) {
    const j = i + Math.floor(random() * (items.length - i));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items.slice(0, n);
}

/**
 * 画面に出す「もしも」の並び（useSyncExternalStore 用）。購読するたび（画面を開く・表示し直すたび）に選び直して知らせる。
 * 読むたびに同じ配列を返す（毎回作り直すと、React が変わったと見て描き直し続けるため）。
 * 選ぶ前とサーバーでは先頭の count 個を返す（事前レンダリングと最初の描画をそろえる）
 */
export function createPremiseDeck(pool: readonly string[], count: number, random: () => number = Math.random) {
  const initial = pool.slice(0, count);
  let current = initial;
  return {
    initial: () => initial,
    current: () => current,
    subscribe(onChange: () => void): () => void {
      current = pickPremises(pool, count, random);
      onChange();
      return () => {};
    },
  };
}
