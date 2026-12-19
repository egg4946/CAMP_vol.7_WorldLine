/**
 * 世界線の提案と編集中の内容（設計書 5.4）。sessionStorage の wl.setupDraft に置き、再読み込みでAIを呼び直さない。
 */
import { z } from "zod";
import { CreateWorldRequest, WorldSetupProposal as WorldSetupProposalSchema } from "@/contracts/schemas";
import type { WorldSetupProposal } from "@/lib/screen-api";

export const SETUP_DRAFT_KEY = "wl.setupDraft";

/** 下書きを作ったときの持ち主。本物のAPIか固定データか（source）と人物像が違えば、その下書きは使わない */
export type DraftOwner = { personaId: string; source: "real" | "fake" };

export type SetupDraft = DraftOwner & {
  premise: string;
  proposal: WorldSetupProposal;
  title: string;
  rules: string[];
  /** 質問の id → 回答（空なら送らない） */
  answers: Record<string, string>;
  /** 作成を送って結果が分からなかった最初の時刻（ISO）。あるあいだは、警告つきの「作り直す」からだけ送る */
  createSentAt?: string;
};

export const SetupDraftSchema = z.object({
  premise: z.string(),
  personaId: z.string(),
  source: z.enum(["real", "fake"]),
  proposal: WorldSetupProposalSchema,
  title: z.string(),
  rules: z.array(z.string()),
  answers: z.record(z.string(), z.string()),
  createSentAt: z.iso.datetime().optional(),
});

export function draftFromProposal(premise: string, proposal: WorldSetupProposal, owner: DraftOwner): SetupDraft {
  return { premise, ...owner, proposal, title: proposal.title, rules: proposal.rules.map((r) => r.description), answers: {} };
}

/** 今の「もしも」・人物像・作成元（本物か固定データか）で、この下書きを使ってよいか */
export function matchesDraft(d: SetupDraft, current: DraftOwner & { premise: string }): boolean {
  return d.premise === current.premise && d.personaId === current.personaId && d.source === current.source;
}

/**
 * 保存中の下書きが、送ったときのものか（同じ「もしも」・人物像・作成元・送った時刻）。
 * 遅れて返った応答で、画面を離れたあとに選び始めた別の下書きを消したり上書きしたりしないために使う
 */
export function isSentDraft(stored: SetupDraft | null, sent: SetupDraft): boolean {
  return (
    stored !== null &&
    sent.createSentAt !== undefined &&
    stored.createSentAt === sent.createSentAt &&
    matchesDraft(stored, { premise: sent.premise, personaId: sent.personaId, source: sent.source })
  );
}

/**
 * 「もしも」を選び直したときに、保存中の下書きを残すか。同じ「もしも」・人物像・作成元で、作成の結果が分からないままなら残す
 * （消すと、作られたかもしれない世界線をもう一度作れてしまう）
 */
export function keepsUnknownDraft(stored: SetupDraft | null, chosen: string, owner: DraftOwner): boolean {
  return stored !== null && stored.createSentAt !== undefined && matchesDraft(stored, { premise: chosen, ...owner });
}

/**
 * 「もしもを選び直す」を押したときに、保存中の下書きを残すか。作成の結果が分からないままなら残す
 * （消すと、同じもしもを選び直したときに結果の確かめに戻れず、作られたかもしれない世界線をもう一度作れてしまう。
 * 別のもしもを選んだときに消すのは keepsUnknownDraft の側）
 */
export function keepsDraftOnPickAgain(stored: SetupDraft | null): boolean {
  return stored !== null && stored.createSentAt !== undefined;
}

/** 作成の結果が分からなかったことを残す。作り直しても、最初に送った時刻を保つ */
export function markCreateSent(d: SetupDraft, sentAt: Date): SetupDraft {
  return { ...d, createSentAt: d.createSentAt ?? sentAt.toISOString() };
}

export function toCreateWorldBody(personaId: string, d: SetupDraft): z.input<typeof CreateWorldRequest> {
  const answers = d.proposal.questions.flatMap((q) => {
    const answer = (d.answers[q.id] ?? "").trim();
    return answer === "" ? [] : [{ questionText: q.text, answer }];
  });
  return { personaId, title: d.title, premise: d.premise, rules: d.rules.map((description) => ({ description })), answers };
}

/** 送る前の確かめ（キーは "title"・"rules"・"rules.0"・"answers.<質問のid>"） */
export function validateDraft(d: SetupDraft): Record<string, string> {
  const errors: Record<string, string> = {};
  const title = d.title.trim();
  if (title.length < 1 || title.length > 50) errors.title = "タイトルを1〜50字で入れてください";
  if (d.rules.length < 1) errors.rules = "ルールを1つ以上入れてください";
  if (d.rules.length > 10) errors.rules = "ルールは10個までです";
  d.rules.forEach((rule, i) => {
    const length = rule.trim().length;
    if (length < 1 || length > 200) errors[`rules.${i}`] = "ルールは1〜200字で書いてください";
  });
  for (const q of d.proposal.questions) {
    const answer = (d.answers[q.id] ?? "").trim();
    if (answer.length > 200) errors[`answers.${q.id}`] = "回答は200字までです";
  }
  return errors;
}

/** validateDraft の結果に、ルールの誤りがあるか（ルールの手直しの欄を自動で開くのは、このときだけ） */
export function hasRuleErrors(errors: Record<string, string>): boolean {
  return Object.keys(errors).some((key) => key === "rules" || key.startsWith("rules."));
}
