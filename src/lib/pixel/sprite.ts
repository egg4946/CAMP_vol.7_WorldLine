/**
 * ドット絵の人物の見た目。IDから決めるので、同じ人はいつも同じ見た目になる（設計書 6.3）。
 * 色は、紺の地に映える中間の明るさの一覧から選ぶ。
 */

export type SpriteLook = { skin: string; hair: string; cloth: string; hairStyle: 0 | 1 | 2 | 3 };

export const PROTAGONIST_SPRITE_ID = "protagonist";

export const SKIN_COLORS = ["#f0c9a0", "#e9b98f", "#d9a77c", "#c08a60", "#9c6b48"] as const;
export const HAIR_COLORS = ["#3b2a22", "#1d1d2b", "#c9873a", "#8a4b2a", "#5a4a6e", "#d8c27a"] as const;
export const CLOTH_COLORS = ["#2f8f80", "#c2553b", "#5a6fb0", "#b8873a", "#8a5aa8", "#4f8a4a", "#c27a9a"] as const;

/** FNV-1a（32bit） */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function spriteFor(id: string): SpriteLook {
  const h = hash(id);
  return {
    skin: SKIN_COLORS[h % SKIN_COLORS.length],
    hair: HAIR_COLORS[(h >>> 4) % HAIR_COLORS.length],
    cloth: CLOTH_COLORS[(h >>> 9) % CLOTH_COLORS.length],
    hairStyle: ((h >>> 14) % 4) as SpriteLook["hairStyle"],
  };
}
