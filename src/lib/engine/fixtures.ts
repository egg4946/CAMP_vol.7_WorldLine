import type { EventCandidate, UserPersona, WorldState } from "./schema";

/** テスト・開発用：時間停止能力を手に入れて3日後の大学生 */
export function samplePersona(): UserPersona {
  return {
    id: "persona-1",
    occupation: "大学生",
    interests: ["ゲーム", "プログラミング"],
    values: ["自由", "仲間"],
    dailyLife: "授業とチーム開発の課題に追われている",
    facts: [
      { id: "pf-1", category: "value", content: "仲間と何かを作ることが好き", source: "user", status: "confirmed" },
      { id: "pf-2", category: "tendency", content: "大きな決断は慎重に行う", source: "ai_inference", status: "unconfirmed" },
      { id: "pf-3", category: "value", content: "将来的に起業したい", source: "ai_inference", status: "rejected" },
    ],
    storyPreference: { realism: 80, surprise: 55, conflict: 35 },
    people: [
      { id: "p-1", nickname: "タク", relation: "friend", note: "お調子者" },
      { id: "p-2", nickname: "ミナ", relation: "school_work", note: "しっかり者" },
    ],
  };
}

export function sampleState(): WorldState {
  return {
    turn: 2,
    premiseLastSeenTurn: 2,
    currentDate: "2026-12-05T09:00:00+09:00",
    premise: "明日から10秒間だけ時間を止められるようになる",
    protagonist: {
      occupation: "大学生",
      money: 50000,
      abilities: ["時間停止（10秒・1日3回）"],
      currentGoals: ["チーム開発の課題を終わらせる"],
      stats: { stamina: 60, morale: 55, reputation: 50, mastery: 30 },
    },
    rules: [{ id: "rule-1", description: "時間停止は最大10秒、1日3回まで。停止中は触れている物だけ動かせる" }],
    facts: [{ id: "fact-ability", content: "主人公は時間を止められる", knownByProtagonist: true }],
    characters: [
      {
        id: "npc-a",
        name: "友人A",
        role: "同じチームの友人",
        goals: ["卒業までに作品を作りたい"],
        knownFactIds: [],
        memories: [],
        relationship: { description: "気の置けない友人", recentChanges: [] },
        trust: 70,
        registeredPersonId: null,
      },
      {
        id: "npc-prof",
        name: "先生",
        role: "大学の先生",
        goals: ["学生に自力で学んでほしい"],
        knownFactIds: [],
        memories: [],
        relationship: { description: "授業の担当教員", recentChanges: [] },
        trust: 50,
        registeredPersonId: null,
      },
    ],
    eventHistory: [
      { id: "ev-1", turn: 1, at: "2026-12-02T08:00:00+09:00", title: "能力に気づく", summary: "朝、時間が止まった", category: "world_change", causeEventIds: [], outcome: null },
      { id: "ev-2", turn: 2, at: "2026-12-03T15:00:00+09:00", title: "友人の前で使う", summary: "物の位置が変わり友人が首をかしげた", category: "relationship", causeEventIds: ["ev-1"], outcome: null },
    ],
    threads: [{ id: "th-1", description: "友人Aが物の位置の違和感を覚えている", originEventId: "ev-2", resolved: false }],
    bonds: [{ characterIds: ["npc-a", "npc-prof"], closeness: 40 }],
    pendingDecision: null,
  };
}

export function candidate(overrides: Partial<EventCandidate> = {}): EventCandidate {
  return {
    id: "cand-1",
    title: "チーム開発の締切が迫る",
    description: "締切まで2日。時間停止を使うか迷う",
    category: "daily",
    causeEventIds: [],
    relatedPersonaFactIds: ["pf-1"],
    involvedCharacterIds: ["npc-a"],
    requiredKnowledge: [],
    effects: [],
    requiresPlayerDecision: true,
    decisionQuestion: "時間停止を使う？",
    ...overrides,
  };
}
