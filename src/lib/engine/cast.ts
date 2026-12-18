/**
 * 登場人物の顔ぶれの変化（加入・退場）。設計書 2026-12-20 登場人物の顔ぶれの変化。
 * AIは描写から、主人公が会った新しい人と、物語から去った人を、本文の引用つきで答えるだけ。
 * 引用が本文に実在するか、上限・登録した人・保留中の決断の関係者などは、プログラムがここで確かめて当てはめる。
 */
import { z } from "zod";
import { initialTrust } from "./relations";
import { EntityId, type Character, type WorldState } from "./schema";

/** ターンの中で人物を加えるときの上限。今の登場人物がこれ以上なら加えない（初期の世界は変えないので、最初から超えていることはある） */
export const MAX_CHARACTERS_TO_ADD = 8;
/** 根拠の引用の長さの上限 */
export const MAX_EVIDENCE_CHARS = 60;
/** 1ターンに加える人の上限 */
const MAX_JOINED = 2;
/** 名前として加えない代名詞（一覧に「相手」のような名前が並ばないように） */
const PRONOUNS: ReadonlySet<string> = new Set(["相手", "その人", "この人", "あの人", "彼", "彼女", "誰か", "あなた"]);

// 件数・文字数の上限は、説明（description）にも書く。生成用のスキーマでは maxLength が外れ、strict では maxItems なども外れるため
// （src/server/ai/json-schema.ts）。上限を超えると生成後の検証で落ち、描写のあとでターンが失敗する
const Evidence = z
  .string()
  .min(1)
  .max(MAX_EVIDENCE_CHARS)
  .describe(`根拠になる本文の一節を、そのまま短く引用する（${MAX_EVIDENCE_CHARS}字まで。その人の name を含める）`);

const JoinedCharacter = z.object({
  name: z.string().min(1).max(30).describe("本文での呼び名そのまま（名前が無ければ本文での呼び方。30字まで）"),
  role: z.string().min(1).max(50).describe("立場・仕事（50字まで）"),
  relationship: z.string().min(1).max(100).describe("主人公との関係。どこで・どう知り合ったか（100字まで）"),
  goals: z.array(z.string().min(1).max(100)).max(2).describe("その人の目的（0〜2件、各100字まで）"),
  evidence: Evidence,
});

/** AIの出力の形（契約 CastChangeOutput の正本）。実際にLLMへ渡すときは buildCastChangeSchema で退場のIDを候補に絞る */
export const CastChange = z.object({
  joined: z.array(JoinedCharacter).max(MAX_JOINED).describe(`このターンに主人公が会った新しい人（0〜${MAX_JOINED}人）`),
  left: z.array(z.object({ characterId: EntityId, evidence: Evidence })),
});
export type CastChange = z.infer<typeof CastChange>;

/** 退場の候補：AIが作った人物のうち、保留中の決断の関係者（protectedIds）を除いた人。登録した現実の知り合いは退場させない */
export function leavableCharacterIds(state: WorldState, protectedIds: readonly string[]): string[] {
  return state.characters.filter((c) => c.registeredPersonId === null && !protectedIds.includes(c.id)).map((c) => c.id);
}

/** LLMに渡す形。退場のIDは候補だけにし、候補が無ければ空の配列だけを許す */
export function buildCastChangeSchema(leavableIds: string[]) {
  const left = (
    leavableIds.length > 0
      ? z.array(z.object({ characterId: z.enum(leavableIds as [string, ...string[]]), evidence: Evidence })).max(leavableIds.length)
      : z.array(z.never()).max(0)
  ).describe("物語から去った人（候補の人数まで。いなければ空）");
  return z.object({ joined: CastChange.shape.joined, left });
}

/** 空白・改行を除いて比べる（AIの引用で、改行や空白の入り方が本文と違っても照合できるように） */
function compact(text: string): string {
  return text.replace(/\s+/g, "");
}

function quotes(source: string, evidence: string): boolean {
  const quote = compact(evidence);
  return quote !== "" && compact(source).includes(quote);
}

/**
 * 顔ぶれの変化を、確かめたうえで当てはめた新しい状態を返す（元の状態は書き換えない）。
 * 退場を先に当てはめる（空いた枠に加入が入れる）。
 * - 退場：退場の候補で、引用が本文か世界の出来事の文にあり、引用にその人の名前が入っているとき（別人の退場を根拠にしない）。
 *   その人を含む親しさも外す。出来事の履歴は残す
 * - 加入：引用が本文にあり、引用に名前が入っていて、今の登場人物と同じ名前ではなく、今の人数が上限未満のとき。
 *   同じターンに退場した人は加え直さない（また会えば、後のターンで戻れる）
 */
export function applyCastChanges(
  state: WorldState,
  output: CastChange,
  context: { narrative: string; worldEventText: string | null; turn: number; protectedIds: readonly string[] },
): WorldState {
  const next = structuredClone(state);
  const sources = [context.narrative, context.worldEventText ?? ""];
  const leavable = new Set(leavableCharacterIds(state, context.protectedIds));
  const leftNames = new Set<string>();
  for (const { characterId, evidence } of output.left) {
    const character = next.characters.find((c) => c.id === characterId);
    if (!character || !leavable.has(characterId) || !evidence.includes(character.name.trim()) || !sources.some((s) => quotes(s, evidence))) continue;
    leftNames.add(character.name.trim());
    next.characters = next.characters.filter((c) => c.id !== characterId);
    next.bonds = next.bonds.filter((b) => !b.characterIds.includes(characterId));
  }

  // 外した人のIDも使わない（同じ人がまた来ても、別の登場人物として扱う）
  const usedIds = new Set(state.characters.map((c) => c.id));
  let n = 1;
  for (const j of output.joined) {
    if (next.characters.length >= MAX_CHARACTERS_TO_ADD) break;
    const name = j.name.trim();
    if (!name || PRONOUNS.has(name) || !j.evidence.includes(name) || !quotes(context.narrative, j.evidence)) continue;
    if (leftNames.has(name) || next.characters.some((c) => c.name.trim() === name)) continue;
    while (usedIds.has(`n-t${context.turn}-${n}`)) n++;
    const id = `n-t${context.turn}-${n}`;
    usedIds.add(id);
    const character: Character = {
      id,
      name,
      role: j.role.trim(),
      goals: j.goals.map((g) => g.trim()).filter((g) => g !== ""),
      knownFactIds: [],
      memories: [],
      relationship: { description: j.relationship.trim(), recentChanges: [] },
      trust: initialTrust(null),
      registeredPersonId: null,
    };
    next.characters.push(character);
  }
  return next;
}
