/**
 * 初期の世界（createInitialWorld）を生成させるスキーマと、作ったあとの直し（設計書 2026-12-05 5.1）。
 * 選択肢の相手の人物は、AIが同じ出力の中で作るので、実在するIDに絞った生成ができない。
 * そこで、AIが作るIDを枠（npc-1〜npc-5・fact-1〜fact-10）に固定する。
 * どの人物・事実を指すか分からない出力（同じIDが2回ある）や、選択肢がちょうど4件で4件とも使える形になっていない出力、
 * 能力を発動させる選択肢（use_ability）を含む出力は、生成時の検証で弾いて作り直しに回す（設計書 2026-12-19 試遊2回目）。
 * 参照が使えない選択肢は、文言ごと捨てる（行動の形だけを直すと、表示と実際の行動がずれるため）。
 */
import { z } from "zod";
import { charactersFromPeople, type InitialWorldDraft } from "./relations";
import {
  ActionApproach,
  ActionKind,
  Character,
  Choice,
  EntityId,
  hasUniqueIds,
  Protagonist,
  WorldFact,
  type UserPersona,
} from "./schema";

export const INITIAL_CHARACTER_IDS = ["npc-1", "npc-2", "npc-3", "npc-4", "npc-5"] as const;
export const INITIAL_FACT_IDS = ["fact-1", "fact-2", "fact-3", "fact-4", "fact-5", "fact-6", "fact-7", "fact-8", "fact-9", "fact-10"] as const;

/** 初期の世界の出力（契約の InitialWorldOutput が代入できる形） */
export type InitialWorldResult = InitialWorldDraft & { openingNarrative: string; choices: Choice[] };

/** 初期の世界を生成させるスキーマ。IDの欄は枠の列挙に絞る（型は InitialWorldOutput と互換） */
export function buildInitialWorldSchema(persona: UserPersona) {
  const characterId = z.enum(INITIAL_CHARACTER_IDS);
  const factId = z.enum(INITIAL_FACT_IDS);
  const targetIds: string[] = [...charactersFromPeople(persona.people).map((c) => c.id), ...INITIAL_CHARACTER_IDS];

  const character = Character.omit({ trust: true, registeredPersonId: true }).extend({
    id: characterId.describe("npc-1 から順に使う（重複させない）"),
    name: visibleText(50),
    role: visibleText(100),
    knownFactIds: z.array(factId),
  });
  const intent = z.object({
    kind: ActionKind,
    targetCharacterId: z.enum(targetIds as [string, ...string[]]).nullable().describe("相手の登場人物のID（身近な人か、作った npc-…）。いなければ null"),
    factId: factId.nullable().describe("打ち明けるなどの対象の事実（作った事実のうち主人公が知っているもの）。無ければ null"),
    approach: ActionApproach,
    summary: visibleText(100),
  });
  const choice = z.object({
    id: EntityId.describe("英数字ID（この中で重複しない）"),
    label: visibleText(100),
    kind: Choice.shape.kind,
    intent,
  });

  return z
    .object({
      protagonist: Protagonist.omit({ stats: true }),
      characters: z.array(character).min(1).max(5),
      facts: z.array(WorldFact.extend({ id: factId.describe("fact-1 から順に使う（重複させない）") })).max(10),
      openingNarrative: visibleText(2000),
      choices: z.array(choice).length(4).refine(hasUniqueIds, { message: "選択肢のIDが重複しています" }),
    })
    .superRefine((output, ctx) => {
      // 生成時の検証で弾けば、gateway の作り直しに回る
      if (!hasUniqueIds(output.characters)) ctx.addIssue({ code: "custom", path: ["characters"], message: "同じIDの人物が2回あります" });
      if (!hasUniqueIds(output.facts)) ctx.addIssue({ code: "custom", path: ["facts"], message: "同じIDの事実が2回あります" });
      const usable = output.choices.filter((c) => isUsable(c.intent, output, persona));
      // 画面に残る選択肢を4件にするため、4件すべてが文言どおりに実行できること
      if (usable.length !== output.choices.length) {
        ctx.addIssue({ code: "custom", path: ["choices"], message: "文言どおりに実行できない選択肢があります" });
      }
      // 導入で premise は出た。最初の選択肢では能力を発動させず、能力に関わる案は発動しない形にする
      if (output.choices.some((c) => c.intent.kind === "use_ability")) {
        ctx.addIssue({ code: "custom", path: ["choices"], message: "最初の選択肢に use_ability があります" });
      }
      // プレイヤーには行動の形が見えないので、同じ文言で別の行動を選ばせない
      if (new Set(usable.map((c) => c.label)).size !== usable.length) {
        ctx.addIssue({ code: "custom", path: ["choices"], message: "実行できる選択肢に、同じ文言のものがあります" });
      }
      // 捨てたあとも「自分らしい」と「意外」の両方を残す（設計書 2026-12-05 5.4）
      if (!usable.some((c) => c.kind === "persona_aligned") || !usable.some((c) => c.kind === "unexpected")) {
        ctx.addIssue({ code: "custom", path: ["choices"], message: "実行できる選択肢に「自分らしい」と「意外」の両方がありません" });
      }
    });
}

/** 初期画面に出す文字列：前後の空白を取り除いてから、空でないこと・上限以内を確かめる */
function visibleText(max: number) {
  return z.string().trim().min(1).max(max);
}

/** 相手がいないと成り立たない行動 */
const NEEDS_TARGET = new Set<ActionKind>(["talk", "reveal", "help", "confront"]);

/**
 * 選択肢を、文言どおりに実行できるか（相手は身近な人か作った人物、事実は作った事実のうち主人公が知っているもの）。
 * 話す・打ち明ける・助ける・対立するは相手が要り、打ち明けるは事実も要る（無いと、成功しても相手に何も伝わらない）。
 */
function isUsable(intent: Choice["intent"], output: Pick<InitialWorldResult, "characters" | "facts">, persona: UserPersona): boolean {
  const targets = new Set([...charactersFromPeople(persona.people).map((c) => c.id), ...output.characters.map((c) => c.id)]);
  if (intent.targetCharacterId === null ? NEEDS_TARGET.has(intent.kind) : !targets.has(intent.targetCharacterId)) return false;
  if (intent.factId === null) return intent.kind !== "reveal";
  return output.facts.some((f) => f.id === intent.factId && f.knownByProtagonist);
}

/**
 * 作ったあとの直し（元は変えない）：人物の knownFactIds から作られなかった事実を捨て、参照が使えない選択肢を文言ごと捨てる。
 * buildInitialWorldSchema の検証を通った出力が前提（IDは重複せず、4件とも使える。念のため、使えない選択肢は捨てる）。
 */
export function sanitizeInitialWorld(output: InitialWorldResult, persona: UserPersona): InitialWorldResult {
  const factIds = new Set(output.facts.map((f) => f.id));
  const characters = output.characters.map((c) => ({ ...structuredClone(c), knownFactIds: c.knownFactIds.filter((id) => factIds.has(id)) }));
  const choices = output.choices.filter((c) => isUsable(c.intent, output, persona)).map((c) => structuredClone(c));
  return { ...structuredClone(output), characters, choices };
}
