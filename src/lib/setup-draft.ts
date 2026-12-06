/**
 * 世界線の提案と編集中の内容（設計書 5.4）。sessionStorage の wl.setupDraft に置き、再読み込みでAIを呼び直さない。
 */
import { z } from "zod";
import { CreateWorldRequest, WorldSetupProposal as WorldSetupProposalSchema } from "@/contracts/schemas";
import type { WorldSetupProposal } from "@/lib/screen-api";

export const SETUP_DRAFT_KEY = "wl.setupDraft";

export type SetupDraft = {
  premise: string;
  proposal: WorldSetupProposal;
  title: string;
  rules: string[];
  /** 質問の id → 回答（空なら送らない） */
  answers: Record<string, string>;
};

export const SetupDraftSchema = z.object({
  premise: z.string(),
  proposal: WorldSetupProposalSchema,
  title: z.string(),
  rules: z.array(z.string()),
  answers: z.record(z.string(), z.string()),
});

export function draftFromProposal(premise: string, proposal: WorldSetupProposal): SetupDraft {
  return { premise, proposal, title: proposal.title, rules: proposal.rules.map((r) => r.description), answers: {} };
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
