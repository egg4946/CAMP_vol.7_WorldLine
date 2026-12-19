/**
 * 登場人物の欄に出す「主人公との関係」の説明。役割と同じ文なら出さない。
 * 身近な人から作った人物は、最初は役割と関係の説明に同じ文（「友人。お調子者」など）が入るので、2行重ねて出さないようにする。
 */
export function relationshipNoteOf(character: { role: string; relationship: { description: string } }): string | null {
  const note = character.relationship.description.trim();
  if (note === "" || note === character.role.trim()) return null;
  return note;
}

/**
 * 関係の最近の変化（最後の1件）。関係の説明が最初のころのまま古くなっても、今の様子が分かるように添える（設計書 2026-12-19 試遊2回目 9）。
 * 無い・空なら null
 */
export function latestRelationshipChangeOf(character: { relationship: { recentChanges: string[] } }): string | null {
  const recent = character.relationship.recentChanges.at(-1)?.trim() ?? "";
  return recent === "" ? null : recent;
}
