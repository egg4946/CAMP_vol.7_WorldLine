/**
 * LLMなしで開発・テストするためのAI実装（AI_PROVIDER=mock）。
 * 入力に応じた「それらしい」固定データを返す。出力は必ず AI出力の契約（src/contracts/ai.ts）を満たし、
 * イベント候補は validateCandidate() を通る（mock.test.ts で検査している）。
 */
import type { ChoicesOutput, InitialWorldOutput, PersonaInferenceOutput, WorldSetupOutput } from "@/contracts/ai";
import type { EventCandidate, SimulationOutput } from "@/lib/engine/schema";
import type { WorldLineAi } from "./port";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class MockWorldLineAi implements WorldLineAi {
  /** @param delayMs 応答の遅延（画面のローディング表示を確認するため。テストでは0） */
  constructor(private readonly delayMs = 400) {}

  async inferPersonaFacts({ persona }: Parameters<WorldLineAi["inferPersonaFacts"]>[0]): Promise<PersonaInferenceOutput> {
    await sleep(this.delayMs);
    const interest = persona.interests[0] ?? "趣味";
    const value = persona.values[0] ?? "自分の時間";
    const candidates: PersonaInferenceOutput["facts"] = [
      { category: "value", content: `${value}を大切にしている` },
      { category: "daily", content: `空いた時間は${interest}に使うことが多い` },
      { category: "tendency", content: "大きな決断は慎重に行う傾向がある" },
      { category: "relation", content: "親しい友人とは気軽に相談し合える" },
    ];
    // 既にある項目（否定されたものを含む）は、もう一度は推測しない
    const known = new Set(persona.facts.map((f) => f.content));
    return { facts: candidates.filter((f) => !known.has(f.content)).slice(0, 3) };
  }

  async proposeWorldSetup({ premise }: Parameters<WorldLineAi["proposeWorldSetup"]>[0]): Promise<WorldSetupOutput> {
    await sleep(this.delayMs);
    return {
      title: premise.length > 20 ? `${premise.slice(0, 20)}…` : premise,
      // ルールに premise を埋め込まない（premise は最大200文字、ルールも最大200文字のため）
      rules: [
        { description: "この出来事は主人公にだけ起きている" },
        { description: "能力や出来事の存在は、最初は誰にも知られていない" },
      ],
      questions: [
        {
          text: "この出来事を、周りの人に打ち明けますか？",
          options: ["誰にも言わない", "親しい人にだけ言う", "隠す必要はない", "状況による"],
          allowFreeText: true,
        },
        {
          text: "今の生活は続けたいですか？",
          options: ["今まで通り続けたい", "少し変えたい", "全く違う生活を始めたい"],
          allowFreeText: false,
        },
      ],
    };
  }

  async createInitialWorld({
    persona,
    premise,
  }: Parameters<WorldLineAi["createInitialWorld"]>[0]): Promise<InitialWorldOutput> {
    await sleep(this.delayMs);
    return {
      protagonist: { occupation: persona.occupation, money: 50000, abilities: [], currentGoals: ["いつも通りの生活を送る"] },
      characters: [
        {
          id: "npc-friend",
          name: "友人A",
          role: "よく一緒にいる友人",
          goals: ["卒業までに作品を作りたい"],
          knownFactIds: [],
          memories: [],
          relationship: { description: "気の置けない友人", recentChanges: [] },
        },
        {
          id: "npc-family",
          name: "家族",
          role: "実家の家族",
          goals: ["主人公に元気でいてほしい"],
          knownFactIds: [],
          memories: [],
          relationship: { description: "ときどき連絡を取る", recentChanges: [] },
        },
      ],
      facts: [{ id: "fact-premise", content: premise, knownByProtagonist: true }],
      openingNarrative: `いつもと同じ朝のはずだった。けれど、目を覚ましたあなたは気づく。——${premise}。\n今日も予定はいつも通り入っている。さて、どうする？`,
      choices: [
        {
          id: "c-keep",
          label: "何事もなかったように、いつも通り過ごす",
          kind: "persona_aligned",
          intent: { kind: "work", targetCharacterId: null, factId: null, approach: "normal", summary: "いつも通り過ごす" },
        },
        {
          id: "c-test",
          label: "まずは一人で、何が起きているのか確かめる",
          kind: "persona_aligned",
          intent: { kind: "use_ability", targetCharacterId: null, factId: null, approach: "careful", summary: "一人で確かめる" },
        },
        {
          id: "c-tell",
          label: "すぐに友人Aに打ち明ける",
          kind: "unexpected",
          // 登場人物のIDは、身近な人と合わせた最終的な状態でプログラムが検証する（設計書 6.4）
          intent: { kind: "reveal", targetCharacterId: "npc-friend", factId: "fact-premise", approach: "bold", summary: "友人Aに打ち明ける" },
        },
      ],
    };
  }

  async proposeEvents({ state, persona }: Parameters<WorldLineAi["proposeEvents"]>[0]): Promise<SimulationOutput> {
    await sleep(this.delayMs);
    const n = state.turn + 1;
    const friend = state.characters[0];
    const personaFactIds = persona.facts.filter((f) => f.status !== "rejected").map((f) => f.id).slice(0, 1);
    const lastEvent = state.eventHistory.at(-1);
    const openThread = state.threads.find((t) => !t.resolved);

    const candidates: EventCandidate[] = [
      {
        id: `mock-ev-${n}-daily`,
        title: "いつもの予定が迫る",
        description: "変わってしまった世界でも、授業や課題の予定は待ってくれない。",
        category: "daily",
        causeEventIds: lastEvent ? [lastEvent.id] : [],
        relatedPersonaFactIds: personaFactIds,
        involvedCharacterIds: [],
        requiredKnowledge: [],
        effects: [{ type: "add_goal", goal: "目の前の予定をこなす" }],
        requiresPlayerDecision: true,
        decisionQuestion: "目の前の予定を優先する？",
      },
      {
        id: `mock-ev-${n}-accident`,
        title: "小さな違和感",
        description: "ふとした瞬間、出来事の影響が思わぬ形で表に出かける。",
        category: "accident",
        causeEventIds: [],
        relatedPersonaFactIds: [],
        involvedCharacterIds: [],
        requiredKnowledge: [],
        effects: [{ type: "open_thread", thread: { id: `mock-th-${n}`, description: "誰かに気づかれたかもしれない" } }],
        requiresPlayerDecision: false,
        decisionQuestion: null,
      },
    ];

    if (friend) {
      candidates.push({
        id: `mock-ev-${n}-relationship`,
        title: `${friend.name}からの誘い`,
        description: `${friend.name}が、自分の目的のために主人公に声をかけてくる。`,
        category: "relationship",
        causeEventIds: [],
        relatedPersonaFactIds: personaFactIds,
        involvedCharacterIds: [friend.id],
        requiredKnowledge: [],
        effects: [{ type: "relationship_change", characterId: friend.id, change: "一緒に過ごす時間が増えた" }],
        requiresPlayerDecision: true,
        decisionQuestion: `${friend.name}の誘いに乗る？`,
      });
    }

    if (openThread) {
      candidates.push({
        id: `mock-ev-${n}-past`,
        title: "以前の出来事がつながる",
        description: `「${openThread.description}」が、今になって形になる。`,
        category: "past_effect",
        causeEventIds: [openThread.originEventId].filter((id) => state.eventHistory.some((e) => e.id === id)),
        relatedPersonaFactIds: [],
        involvedCharacterIds: [],
        requiredKnowledge: [],
        effects: [{ type: "resolve_thread", threadId: openThread.id }],
        requiresPlayerDecision: true,
        decisionQuestion: "この出来事にどう向き合う？",
      });
    }

    return { candidates };
  }

  async *narrateTurn({ event, choiceTaken, signal }: Parameters<WorldLineAi["narrateTurn"]>[0]): AsyncGenerator<string> {
    const action = choiceTaken.type === "choice" ? choiceTaken.label : choiceTaken.text;
    const text = `あなたは「${action}」と決めた。\nそして、${event.title}。${event.description}\nこの出来事は、これからの毎日に少しずつ影響していきそうだ。`;
    // 文字を少しずつ返して、ストリーミング表示を確認できるようにする
    for (let i = 0; i < text.length; i += 8) {
      if (signal?.aborted) return;
      await sleep(this.delayMs / 10);
      yield text.slice(i, i + 8);
    }
  }

  async proposeChoices({ state }: Parameters<WorldLineAi["proposeChoices"]>[0]): Promise<ChoicesOutput> {
    await sleep(this.delayMs);
    const n = state.turn;
    // 相談相手は、主人公への信頼がいちばん高い人物（いなければ相手なし）
    const confidant = [...state.characters].sort((a, b) => b.trust - a.trust)[0];
    return {
      choices: [
        {
          id: `c-${n}-careful`,
          label: "慎重に様子を見る",
          kind: "persona_aligned",
          intent: { kind: "rest", targetCharacterId: null, factId: null, approach: "careful", summary: "様子を見る" },
        },
        {
          id: `c-${n}-friend`,
          label: "信頼できる人に相談する",
          kind: "persona_aligned",
          intent: { kind: "talk", targetCharacterId: confidant?.id ?? null, factId: null, approach: "normal", summary: "信頼できる人に相談する" },
        },
        {
          id: `c-${n}-bold`,
          label: "思い切って行動に出る",
          kind: "unexpected",
          intent: { kind: "other", targetCharacterId: null, factId: null, approach: "bold", summary: "思い切って行動に出る" },
        },
      ],
    };
  }
}
