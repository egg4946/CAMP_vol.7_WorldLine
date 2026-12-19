/**
 * try-turn の固定のケース（入力の組み立てだけ）。CLI を動かさずにテストから同じ入力を作れるよう、ここに分ける。
 */
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { charactersFromPeople } from "@/lib/engine/relations";
import type { Choice, WorldState } from "@/lib/engine/schema";
import { seededRng } from "@/lib/engine/scoring";
import type { TurnInput } from "@/server/simulation/turn";

export type CaseName = "normal" | "heavy" | "reaction" | "premise";

export const persona = samplePersona();

export function baseState(): WorldState {
  const s = sampleState();
  s.characters.push(...charactersFromPeople(persona.people));
  return s;
}

/** sampleState から作った最初の選択肢 */
export const firstChoices: Choice[] = [
  { id: "c-talk", label: "友人Aに最近の様子を聞いてみる", kind: "persona_aligned", intent: { kind: "talk", targetCharacterId: "npc-a", factId: null, approach: "normal", summary: "友人Aと話す" } },
  { id: "c-work", label: "チーム開発の課題を進める", kind: "persona_aligned", intent: { kind: "work", targetCharacterId: null, factId: null, approach: "careful", summary: "課題を進める" } },
];

/** reaction のケースの行動：能力を大胆に使う（目立つ行動。AIの読み替えを通さないよう選択肢から進める）。
 * 世界の出来事のプロンプトには intent.summary だけが届く（label は届かない）ので、summary に何をしたかを具体的に書く */
export const reactionChoice: Choice = {
  id: "c-loud",
  label: "友人Aの目の前で、時間を止めてペンを消してみせる",
  kind: "unexpected",
  intent: { kind: "use_ability", targetCharacterId: "npc-a", factId: null, approach: "bold", summary: "友人Aの目の前で時間を止め、ペンを消してみせる" },
};

/**
 * reaction のケースの乱数の種（回数によらず固定）。この種で、世界の出来事が行動への反応のタネになる
 * （主人公のいる場面。try-turn.test.ts で確かめる）
 */
export const REACTION_SEED = 1;

/** 通常の抽選なら出来事が起きない種を固定し、出番の強制で起きることを確かめる。 */
const PREMISE_SEED = 5;

export function turnInput(name: CaseName, state: WorldState, choices: Choice[], seed: number): Omit<TurnInput, "ai"> {
  const common = { persona, state, choices, rng: seededRng(seed) };
  switch (name) {
    case "normal":
      return { ...common, action: { type: "choice", choiceId: choices[0].id }, timeSkip: "day", worldEvent: "never" };
    case "heavy":
      return { ...common, action: { type: "free_text", text: "友人Aに能力のことを打ち明ける" }, timeSkip: "week", worldEvent: "always" };
    case "reaction":
      return {
        ...common,
        choices: [reactionChoice],
        rng: seededRng(REACTION_SEED),
        action: { type: "choice", choiceId: reactionChoice.id },
        timeSkip: "week",
        worldEvent: "always",
      };
    case "premise":
      return {
        ...common,
        state: { ...state, turn: 2, premiseLastSeenTurn: 0, abilityLastActivatedAt: null },
        choices: firstChoices,
        rng: seededRng(PREMISE_SEED),
        action: { type: "choice", choiceId: firstChoices[0].id },
        timeSkip: "day",
        worldEvent: "auto",
      };
  }
}
