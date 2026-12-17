import { TRUST_COMMENTS } from "@/lib/copy";

export type TrustBand = 0 | 1 | 2 | 3 | 4;

/** 信頼（0〜100）を5段階に分ける：0〜19・20〜39・40〜59・60〜79・80〜100 */
export function trustBand(trust: number): TrustBand {
  return Math.min(4, Math.max(0, Math.floor(trust / 20))) as TrustBand;
}

/**
 * 登場人物のひとこと（その人から見たあなた）。AIを呼ばず、公開用の状態にある信頼と関係の最近の変化だけで決める。
 * 段階の中の文は人物のIDから決まった1つを選ぶ（再描画のたびに文が変わらないように）。
 */
export function trustCommentOf(character: { id: string; trust: number; relationship: { recentChanges: string[] } }): {
  line: string;
  recent: string | null;
} {
  const lines = TRUST_COMMENTS[trustBand(character.trust)];
  let sum = 0;
  for (const ch of character.id) sum += ch.codePointAt(0) ?? 0;
  const recent = character.relationship.recentChanges.at(-1)?.trim() ?? "";
  return { line: lines[sum % lines.length], recent: recent === "" ? null : recent };
}
