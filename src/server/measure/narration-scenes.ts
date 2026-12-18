/**
 * 描写の読み比べ（try:narration）に使う、固定の5場面（設計書 2026-12-19-cloud-llm-design.md の 6.3）。
 * 比べる2つのモデル（Gemini・Luna）のどちらにも作らせず、手で書いた。
 * 前のターンの反映を見られるよう、どの場面にも過去の出来事が2件以上ある（fixtures の sampleState から始める）。
 * 行動の成功・一部成功・失敗、主人公のいる・いない出来事、決断のある出来事が混ざるようにしてある。
 */
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import type { ActionIntent, EventCandidate, OutcomeLevel, WorldState } from "@/lib/engine/schema";
import type { NarrateTurnInput } from "@/server/ai/port";

export type NarrationScene = { id: string; label: string; input: Omit<NarrateTurnInput, "signal"> };

type SceneSpec = {
  id: string;
  label: string;
  intent: ActionIntent;
  level: OutcomeLevel;
  taken: NarrateTurnInput["choiceTaken"];
  elapsedDays: number;
  /** 世界の出来事（無ければ null）。起きた日は開始から何日後か */
  event: { candidate: EventCandidate; day: number; withoutProtagonist: boolean } | null;
  stats: Partial<WorldState["protagonist"]["stats"]>;
};

const DAY_MS = 86_400_000;

function addDays(iso: string, days: number): string {
  // 日本時間の表記のまま日付を進める（fixtures の日時は +09:00）
  const date = new Date(Date.parse(iso) + days * DAY_MS);
  const jst = new Date(date.getTime() + 9 * 3_600_000).toISOString().slice(0, 19);
  return `${jst}+09:00`;
}

function build(spec: SceneSpec): NarrationScene {
  const before = sampleState();
  const turn = before.turn + 1;
  const actionAt = before.currentDate;
  const after: WorldState = structuredClone(before);
  after.turn = turn;
  after.currentDate = addDays(before.currentDate, spec.elapsedDays);
  after.protagonist.stats = { ...after.protagonist.stats, ...spec.stats };
  after.eventHistory.push({
    id: `action-t${turn}`,
    turn,
    at: actionAt,
    title: spec.intent.summary,
    summary: spec.intent.summary,
    category: "protagonist",
    causeEventIds: [],
    outcome: spec.level,
  });
  let worldEventScene: NarrateTurnInput["worldEventScene"] = null;
  if (spec.event) {
    const at = addDays(before.currentDate, spec.event.day);
    const c = spec.event.candidate;
    after.eventHistory.push({ id: c.id, turn, at, title: c.title, summary: c.description, category: c.category, causeEventIds: c.causeEventIds, outcome: null });
    worldEventScene = { at, withoutProtagonist: spec.event.withoutProtagonist };
    if (c.requiresPlayerDecision && c.decisionQuestion) after.pendingDecision = { eventId: c.id, question: c.decisionQuestion };
  }
  return {
    id: spec.id,
    label: spec.label,
    input: {
      persona: samplePersona(),
      before,
      after,
      action: { intent: spec.intent, outcome: { level: spec.level, chance: 0.6, effects: [] } },
      worldEvent: spec.event?.candidate ?? null,
      worldEventScene,
      elapsedDays: spec.elapsedDays,
      choiceTaken: spec.taken,
      respondedDecision: null,
    },
  };
}

function event(overrides: Partial<EventCandidate> & Pick<EventCandidate, "id" | "title" | "description" | "category">): EventCandidate {
  return {
    causeEventIds: ["ev-2"],
    relatedPersonaFactIds: [],
    involvedCharacterIds: [],
    requiredKnowledge: [],
    effects: [],
    requiresPlayerDecision: false,
    decisionQuestion: null,
    ...overrides,
  };
}

export const NARRATION_SCENES: readonly NarrationScene[] = [
  build({
    id: "s1-success-quiet",
    label: "成功・選択肢・出来事なし",
    intent: { kind: "talk", targetCharacterId: "npc-a", factId: null, approach: "careful", summary: "友人Aに、最近の様子をそれとなく聞く" },
    level: "success",
    taken: { type: "choice", choiceId: "c-1", label: "友人Aに、最近の様子をそれとなく聞く" },
    elapsedDays: 1,
    event: null,
    stats: { morale: 60 },
  }),
  build({
    id: "s2-failure-free",
    label: "失敗・自由入力・出来事なし",
    intent: { kind: "use_ability", targetCharacterId: null, factId: "fact-ability", approach: "bold", summary: "講義中に時間を止めて、先生の板書を先に写す" },
    level: "failure",
    taken: { type: "free_text", text: "講義中に時間を止めて、先生の板書を先に写す" },
    elapsedDays: 1,
    event: null,
    stats: { stamina: 50, morale: 48 },
  }),
  build({
    id: "s3-partial-event",
    label: "一部成功・主人公のいる出来事",
    intent: { kind: "work", targetCharacterId: null, factId: null, approach: "normal", summary: "チーム開発の課題を、徹夜で進める" },
    level: "partial",
    taken: { type: "choice", choiceId: "c-2", label: "チーム開発の課題を、徹夜で進める" },
    elapsedDays: 3,
    event: {
      candidate: event({
        id: "ev-deadline",
        title: "先生が締切を一日だけ延ばす",
        description: "先生が、チームの進み具合を見て、課題の締切を一日だけ延ばすと告げた",
        category: "daily",
        involvedCharacterIds: ["npc-prof"],
      }),
      day: 2,
      withoutProtagonist: false,
    },
    stats: { stamina: 45, mastery: 35 },
  }),
  build({
    id: "s4-success-absent",
    label: "成功・主人公のいない出来事",
    intent: { kind: "rest", targetCharacterId: null, factId: null, approach: "normal", summary: "能力を使わずに、一日ゆっくり休む" },
    level: "success",
    taken: { type: "choice", choiceId: "c-3", label: "能力を使わずに、一日ゆっくり休む" },
    elapsedDays: 2,
    event: {
      candidate: event({
        id: "ev-consult",
        title: "友人Aが先生に違和感を相談する",
        description: "主人公のいない研究室で、友人Aが先生に「物の位置が勝手に変わる気がする」と打ち明けた",
        category: "relationship",
        involvedCharacterIds: ["npc-a", "npc-prof"],
      }),
      day: 1,
      withoutProtagonist: true,
    },
    stats: { stamina: 70 },
  }),
  build({
    id: "s5-decision",
    label: "成功・決断のある出来事",
    intent: { kind: "help", targetCharacterId: "npc-a", factId: null, approach: "normal", summary: "友人Aの課題の手伝いをする" },
    level: "success",
    taken: { type: "choice", choiceId: "c-4", label: "友人Aの課題の手伝いをする" },
    elapsedDays: 2,
    event: {
      candidate: event({
        id: "ev-confront",
        title: "友人Aが「止まった瞬間」を見たと言う",
        description: "帰り道、友人Aが真剣な顔で「昨日、お前の周りだけ時間が止まったように見えた」と言った",
        category: "relationship",
        involvedCharacterIds: ["npc-a"],
        requiresPlayerDecision: true,
        decisionQuestion: "友人Aに、能力のことを打ち明ける？",
      }),
      day: 2,
      withoutProtagonist: false,
    },
    stats: { morale: 58, reputation: 52 },
  }),
];
