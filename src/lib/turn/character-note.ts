/**
 * 登場人物の欄に出す「主人公との関係」の説明。役割と同じ文なら出さない。
 * 身近な人から作った人物は、最初は役割と関係の説明に同じ文（「友人。お調子者」など）が入るので、2行重ねて出さないようにする。
 */
export function relationshipNoteOf(character: { role: string; relationship: { description: string } }): string | null {
  const note = character.relationship.description.trim();
  if (note === "" || note === character.role.trim()) return null;
  return note;
}
