import { z } from "zod";
import { ActionApproach, ActionKind, Choice, EntityId, hasUniqueIds, type WorldState } from "./schema";

/**
 * 行動の形を生成させるスキーマ。相手は実在する人物のIDか null、対象の事実は **主人公が知っている** 事実のIDか null に絞る（設計書 6.4）。
 * 打ち明ける（reveal）は相手と事実の両方が要る。無いと、成功しても相手に何も伝わらず、物語と状態が食い違うので、生成時の検証で弾いて作り直しに回す。
 * （型としては ActionIntent と互換。使う前に validateIntent でも検証する）
 */
export function buildActionIntentSchema(state: WorldState) {
  return z
    .object({
      kind: ActionKind,
      targetCharacterId: nullableIdOf(state.characters.map((c) => c.id)).describe("相手の登場人物のID。いなければ null"),
      factId: nullableIdOf(state.facts.filter((f) => f.knownByProtagonist).map((f) => f.id)).describe(
        "打ち明けるなどの対象の事実（主人公が知っている事実のID）。無ければ null",
      ),
      approach: ActionApproach,
      summary: z.string().min(1).max(100).describe("ひとことの要約"),
    })
    .superRefine((intent, ctx) => {
      if (intent.kind !== "reveal") return;
      if (intent.targetCharacterId === null) ctx.addIssue({ code: "custom", path: ["targetCharacterId"], message: "打ち明ける相手がいません" });
      if (intent.factId === null) ctx.addIssue({ code: "custom", path: ["factId"], message: "打ち明ける事実がありません" });
    });
}

/** 次の選択肢（2〜4件）。各選択肢の行動の形は、今の状態で使えるIDに絞る */
export function buildChoicesOutputSchema(state: WorldState) {
  const choice = z.object({
    id: EntityId.describe("英数字ID（この中で重複しない）"),
    // 画面に出す文字列：前後の空白を取り除いてから、空でないこと・上限以内を確かめる（初期の選択肢と同じ）
    label: z.string().trim().min(1).max(100),
    kind: Choice.shape.kind,
    intent: buildActionIntentSchema(state),
  });
  return z.object({
    choices: z
      .array(choice)
      .min(2)
      .max(4)
      .refine(hasUniqueIds, { message: "選択肢のIDが重複しています" })
      // プレイヤーには行動の形が見えないので、同じ文言で別の行動を選ばせない（生成時の検証で弾けば、gateway の作り直しに回る）
      .refine((cs) => new Set(cs.map((c) => c.label)).size === cs.length, { message: "同じ文言の選択肢があります" }),
  });
}

/** 自由入力の読み替え（行動の形と、世界のルールに反するか） */
export function buildInterpretationSchema(state: WorldState) {
  return z.object({
    intent: buildActionIntentSchema(state),
    feasible: z.boolean().describe("世界のルールに反しなければ true（成功しそうかは考えない）"),
  });
}

function nullableIdOf(ids: string[]) {
  return ids.length > 0 ? z.enum(ids as [string, ...string[]]).nullable() : z.null();
}
