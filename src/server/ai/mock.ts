/**
 * LLMなしで開発・テストするためのAI実装（AI_PROVIDER=mock）。
 * 入力に応じた「それらしい」固定データを返す。出力は必ず AI出力の契約（src/contracts/ai.ts）を満たし、
 * イベント候補は validateCandidate() を通る（mock.test.ts で検査している）。
 */
import type { CastChangeOutput, ChoicesOutput, InitialWorldOutput, PersonaInferenceOutput, WorldSetupOutput } from "@/contracts/ai";
import type { ActionApproach, ActionInterpretation, ActionKind, EventCandidate, OutcomeLevel, SimulationOutput } from "@/lib/engine/schema";
import { cutText } from "@/lib/text";
import type { WorldLineAi } from "./port";

/** 遅延なし（テスト）のときはタイマーを使わない（Windows ではタイマーの最小単位が長く、何十ターンも回すテストが遅くなるため） */
const sleep = (ms: number) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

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
      title: premise.length > 20 ? `${cutText(premise, 20)}…` : premise,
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
        // 最初の選択肢は4件で、能力は発動させない（設計書 2026-12-19 試遊2回目）
        {
          id: "c-test",
          label: "まずは一人で、何が起きたのか整理する",
          kind: "persona_aligned",
          intent: { kind: "other", targetCharacterId: null, factId: null, approach: "careful", summary: "一人で整理する" },
        },
        {
          id: "c-tell",
          label: "すぐに友人Aに打ち明ける",
          kind: "unexpected",
          // 登場人物のIDは、身近な人と合わせた最終的な状態でプログラムが検証する（設計書 6.4）
          intent: { kind: "reveal", targetCharacterId: "npc-friend", factId: "fact-premise", approach: "bold", summary: "友人Aに打ち明ける" },
        },
        {
          id: "c-rest",
          label: "今日は家でゆっくり様子を見る",
          kind: "persona_aligned",
          intent: { kind: "rest", targetCharacterId: null, factId: null, approach: "careful", summary: "家で様子を見る" },
        },
      ],
    };
  }

  /**
   * 自由入力の簡易な読み替え。名前が出てくる登場人物を相手にし、言葉から行動の種類を決める。
   * 人に向けた行動なのに相手が世界にいなければ、相手なし・その他にする（設計書 6.11）。
   * ルールの判定は簡易：10秒を超えて時間を止める行動だけ feasible=false（固定データのルール「時間停止は最大10秒」を想定）
   */
  async interpretAction({ state, text }: Parameters<WorldLineAi["interpretAction"]>[0]): Promise<ActionInterpretation> {
    await sleep(this.delayMs);
    const target = state.characters.find((c) => text.includes(c.name)) ?? null;
    let kind: ActionKind = "other";
    for (const [pattern, k] of KIND_PATTERNS) {
      if (pattern.test(text)) {
        kind = k;
        break;
      }
    }
    if (target === null && PERSONAL_KINDS.has(kind)) kind = "other";
    const knownFact = state.facts.find((f) => f.knownByProtagonist);
    // 打ち明ける事実が無ければ、打ち明けるにはしない（相手と事実の両方が必須。buildActionIntentSchema）
    if (kind === "reveal" && !knownFact) kind = "talk";
    const factId = kind === "reveal" && knownFact ? knownFact.id : null;
    const approach: ActionApproach = /慎重|そっと|こっそり/.test(text) ? "careful" : /思い切|大胆|堂々/.test(text) ? "bold" : "normal";
    const seconds = /(\d+)\s*秒/.exec(text);
    const feasible = !(seconds && Number(seconds[1]) > 10);
    return {
      intent: { kind, targetCharacterId: target?.id ?? null, factId, approach, summary: cutText(text, 100) },
      feasible,
    };
  }

  /** タネに沿った出来事を2件（決断が要らないもの・要るもの）返す。人物・カテゴリ・伏線はタネの範囲だけ */
  async proposeEvents({ state, persona, seed, action }: Parameters<WorldLineAi["proposeEvents"]>[0]): Promise<SimulationOutput> {
    await sleep(this.delayMs);
    const n = state.turn + 1;
    const people = state.characters.filter((c) => seed.characterIds.includes(c.id));
    const names = people.map((c) => c.name).join("と") || "誰か";
    const known = new Set(state.eventHistory.map((e) => e.id));
    const causeEventIds = seed.causeEventIds.filter((id) => known.has(id));
    const personaFactIds = persona.facts.filter((f) => f.status !== "rejected").map((f) => f.id).slice(0, 1);
    const thread = seed.threadId === null ? undefined : state.threads.find((t) => t.id === seed.threadId && !t.resolved);

    const effects: EventCandidate["effects"] = [];
    if (seed.withoutProtagonist && people.length >= 2) {
      effects.push({ type: "change_bond", characterIds: [people[0].id, people[1].id], delta: 3 });
    } else if (people[0]) {
      effects.push({ type: "change_trust", characterId: people[0].id, delta: action.level === "failure" ? -2 : 2 });
      effects.push({ type: "relationship_change", characterId: people[0].id, change: "一緒に過ごす時間が増えた" });
    }
    if (thread) effects.push({ type: "resolve_thread", threadId: thread.id });

    const aftermath = seed.category === "world_change" ? `「${state.premise}」の余波が、身近な暮らしに残っている。` : "";
    const scene = seed.withoutProtagonist ? `あなたのいないところで、${names}があなたの様子について話していた。` : `${names}が、あなたの「${action.intent.summary}」をきっかけに動き出す。`;
    return {
      candidates: [
        {
          id: `mock-ev-${n}-a`,
          title: seed.withoutProtagonist ? `${names}の会話` : `${names}の変化`,
          description: aftermath + scene,
          category: seed.category,
          causeEventIds,
          relatedPersonaFactIds: personaFactIds,
          involvedCharacterIds: people.map((c) => c.id),
          requiredKnowledge: [],
          effects,
          requiresPlayerDecision: false,
          decisionQuestion: null,
        },
        // 主人公のいないタネなら、2件目も主人公のいない場面にする（主人公に声をかけたり、決断を求めたりしない）
        seed.withoutProtagonist
          ? {
              id: `mock-ev-${n}-b`,
              title: `${names}の相談`,
              description: `${aftermath}${names}が、あなたのいないところで何かを相談していた。`,
              category: seed.category,
              causeEventIds,
              relatedPersonaFactIds: [],
              involvedCharacterIds: people.map((c) => c.id),
              requiredKnowledge: [],
              effects: [{ type: "open_thread", thread: { id: `mock-th-${n}`, description: "相談の中身はまだわからない" } }],
              requiresPlayerDecision: false,
              decisionQuestion: null,
            }
          : {
              id: `mock-ev-${n}-b`,
              title: `${names}からの誘い`,
              description: `${aftermath}${names}が、自分の目的のために主人公に声をかけてくる。`,
              category: seed.category,
              causeEventIds,
              relatedPersonaFactIds: [],
              involvedCharacterIds: people.map((c) => c.id),
              requiredKnowledge: [],
              effects: [{ type: "open_thread", thread: { id: `mock-th-${n}`, description: "誘いの本当の理由はまだわからない" } }],
              requiresPlayerDecision: true,
              decisionQuestion: `${names}の誘いに乗る？`,
            },
      ],
    };
  }

  async *narrateTurn({ action, worldEvent, elapsedDays, choiceTaken, respondedDecision, signal }: Parameters<WorldLineAi["narrateTurn"]>[0]): AsyncGenerator<string> {
    const taken = choiceTaken.type === "choice" ? choiceTaken.label : choiceTaken.text;
    const lines = [
      respondedDecision ? `「${respondedDecision.question}」——その問いに、あなたは行動で応えた。` : "",
      `あなたは「${taken}」と決めた。結果は${LEVEL_LABELS[action.outcome.level]}だった。`,
      `それから${formatDays(elapsedDays)}が過ぎた。`,
      worldEvent ? `そして、${worldEvent.title}。${worldEvent.description}` : "大きな出来事はなく、日々が静かに流れた。",
      "この出来事は、これからの毎日に少しずつ影響していきそうだ。",
    ];
    const text = lines.filter(Boolean).join("\n");
    // 文字を少しずつ返して、ストリーミング表示を確認できるようにする
    for (let i = 0; i < text.length; i += 8) {
      if (signal?.aborted) return;
      await sleep(this.delayMs / 10);
      yield text.slice(i, i + 8);
    }
  }

  /** 顔ぶれは変えない（mock の描写には新しい人物も退場も出ないため） */
  async detectCastChanges(): Promise<CastChangeOutput> {
    await sleep(this.delayMs);
    return { joined: [], left: [] };
  }

  async proposeChoices({ state, abilityRule }: Parameters<WorldLineAi["proposeChoices"]>[0]): Promise<ChoicesOutput> {
    await sleep(this.delayMs);
    const n = state.turn;
    // 相談相手は、主人公への信頼がいちばん高い人物（いなければ一人で様子を見る）
    const confidant = [...state.characters].sort((a, b) => b.trust - a.trust)[0];
    const question = state.pendingDecision?.question;
    const label = (text: string, answer: string) => (question ? `「${question}」${answer}` : text);
    const goal = state.protagonist.currentGoals[0];
    // 4件：能力（require のときだけ発動する）・目標・相談か様子見・やらかし（設計書 2026-12-19 試遊2回目）
    return {
      choices: [
        abilityRule === "require"
          ? {
              id: `c-${n}-ability`,
              label: label("能力を試してみる", "に、能力を使って応える"),
              kind: "unexpected",
              intent: { kind: "use_ability", targetCharacterId: null, factId: null, approach: "careful", summary: "能力を試す" },
            }
          : {
              id: `c-${n}-think`,
              label: label("能力のことを考える", "について、能力のことを考える"),
              kind: "persona_aligned",
              intent: { kind: "other", targetCharacterId: null, factId: null, approach: "careful", summary: "能力のことを考える" },
            },
        {
          id: `c-${n}-goal`,
          label: label(goal ? `目標に向けて動く（${goal}）` : "目標に向けて動く", "に答えつつ、目標に向けて動く"),
          kind: "persona_aligned",
          intent: { kind: "work", targetCharacterId: null, factId: null, approach: "normal", summary: "目標に向けて動く" },
        },
        confidant
          ? {
              id: `c-${n}-friend`,
              label: label("信頼できる人に相談する", "を、信頼できる人に相談する"),
              kind: "persona_aligned",
              intent: { kind: "talk", targetCharacterId: confidant.id, factId: null, approach: "normal", summary: "信頼できる人に相談する" },
            }
          : {
              id: `c-${n}-careful`,
              label: label("慎重に様子を見る", "には、慎重に様子を見る"),
              kind: "persona_aligned",
              intent: { kind: "rest", targetCharacterId: null, factId: null, approach: "careful", summary: "様子を見る" },
            },
        {
          id: `c-${n}-bold`,
          label: label("思い切って行動に出る", "に、思い切って応じる"),
          kind: "unexpected",
          intent: { kind: "other", targetCharacterId: null, factId: null, approach: "bold", summary: "思い切って行動に出る" },
        },
      ],
      goals: goal ? [goal] : [],
    };
  }
}

/** 言葉から行動の種類を決める（先に一致したものを使う） */
const KIND_PATTERNS: [RegExp, ActionKind][] = [
  [/打ち明け|告白|秘密を話/, "reveal"],
  [/問い詰め|言い返|対立|怒/, "confront"],
  [/助け|手伝/, "help"],
  [/休|寝る|ゆっくり/, "rest"],
  [/時間を止め|能力/, "use_ability"],
  [/課題|勉強|働|バイト|授業/, "work"],
  [/話|相談|誘/, "talk"],
];
/** 相手がいる前提の行動 */
const PERSONAL_KINDS = new Set<ActionKind>(["talk", "reveal", "help", "confront"]);

const LEVEL_LABELS: Record<OutcomeLevel, string> = { success: "成功", partial: "一部成功", failure: "失敗" };

function formatDays(days: number): string {
  return days < 1 ? `${Math.round(days * 24)}時間` : `${Math.round(days)}日`;
}
