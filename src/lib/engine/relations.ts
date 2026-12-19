/**
 * 身近な人（現実の人間関係）から、世界線の最初の登場人物・信頼・親しさを作る（設計書 6.2・6.3・6.11）。
 * 数値の初期値はプログラムが決める。AIの出力には数値を含めない。
 */
import { bondKey, DEFAULT_CLOSENESS } from "./apply";
import type {
  Bond,
  Character,
  Choice,
  Protagonist,
  RegisteredPerson,
  RelationKind,
  UserPersona,
  WorldFact,
  WorldRule,
  WorldState,
} from "./schema";

/** 主人公の数値の初期値 */
export const INITIAL_STATS: Readonly<Protagonist["stats"]> = Object.freeze({
  stamina: 50,
  morale: 50,
  reputation: 50,
  mastery: 50,
});

/** 関係の区分の日本語名（描写の材料） */
export const RELATION_LABELS: Readonly<Record<RelationKind, string>> = {
  friend: "友人",
  school_work: "同じ学校や職場",
  family: "家族",
  partner: "恋人",
  senior_junior: "先輩後輩",
  other: "その他",
};

const TRUST_BY_RELATION: Readonly<Record<RelationKind, number>> = {
  partner: 80,
  family: 75,
  friend: 70,
  school_work: 60,
  senior_junior: 55,
  other: 45,
};
/** AIが作った人物（身近な人ではない）の信頼 */
const TRUST_UNREGISTERED = 40;

/** 登録した人どうしの親しさ：同じ区分（同じゼミ同士など）は高め */
const CLOSENESS_SAME_RELATION = 60;
const CLOSENESS_OTHER_RELATION = 45;

/** 身近な人から作る登場人物のID（身近な人のIDは最大90文字なので、100文字に収まる） */
function characterIdOf(person: RegisteredPerson): string {
  return `p-${person.id}`;
}

export function charactersFromPeople(people: RegisteredPerson[]): Character[] {
  return people.map((person) => {
    const label = RELATION_LABELS[person.relation];
    const note = person.note.trim();
    const description = note ? `${label}。${note}` : label;
    return {
      id: characterIdOf(person),
      name: person.nickname,
      role: description,
      goals: [],
      knownFactIds: [],
      memories: [],
      relationship: { description, recentChanges: [] },
      trust: initialTrust(person.relation),
      registeredPersonId: person.id,
    };
  });
}

/** 主人公への信頼の初期値。AIが作った人物は null */
export function initialTrust(relation: RelationKind | null): number {
  return relation === null ? TRUST_UNREGISTERED : TRUST_BY_RELATION[relation];
}

/** 登録した人どうしの全組の親しさ。AIが作った人物の組は作らない（getCloseness が既定値を返す） */
export function initialBonds(characters: Character[], people: RegisteredPerson[]): Bond[] {
  const personById = new Map(people.map((p) => [p.id, p]));
  const registered = characters.flatMap((c) => {
    const person = c.registeredPersonId === null ? undefined : personById.get(c.registeredPersonId);
    return person ? [{ id: c.id, relation: person.relation }] : [];
  });
  const bonds: Bond[] = [];
  for (let i = 0; i < registered.length; i++) {
    for (let j = i + 1; j < registered.length; j++) {
      const a = registered[i];
      const b = registered[j];
      bonds.push({
        characterIds: bondKey(a.id, b.id),
        closeness: a.relation === b.relation ? CLOSENESS_SAME_RELATION : CLOSENESS_OTHER_RELATION,
      });
    }
  }
  return bonds;
}

/** 初期の世界の素材（AIの出力 InitialWorldOutput のうち、状態に使う部分。数値を含まない） */
export type InitialWorldDraft = {
  protagonist: Omit<Protagonist, "stats">;
  characters: Omit<Character, "trust" | "registeredPersonId">[];
  facts: WorldFact[];
};

/**
 * AIが作った初期の世界の素材に、身近な人と数値の初期値を組み込んで、最初の WorldState（turn 0）を作る。
 * 身近な人は全員が登場人物になる。最初の選択肢も保存するときは buildInitialWorld を使う。
 */
export function buildInitialState(
  draft: InitialWorldDraft,
  input: { persona: UserPersona; premise: string; rules: WorldRule[]; startDate: string },
): WorldState {
  return buildInitialWorld({ ...draft, choices: [] }, input).state;
}

/**
 * buildInitialState と同じ状態に加えて、最初の選択肢を返す。
 * AIの人物のIDが身近な人の登場人物ID（p-<id>）と重なったら、AIの人物を使われていない別のID（ai-<n>）で残し、
 * 最初の選択肢の相手（intent.targetCharacterId）も付け替える（重なったIDのままだと、身近な人への行動にすり替わるため）。
 */
export function buildInitialWorld(
  draft: InitialWorldDraft & { choices: Choice[] },
  input: { persona: UserPersona; premise: string; rules: WorldRule[]; startDate: string },
): { state: WorldState; choices: Choice[] } {
  const people = charactersFromPeople(input.persona.people);
  const taken = new Set([...people.map((c) => c.id), ...draft.characters.map((c) => c.id)]);
  const renamed = new Map<string, string>();
  const peopleIds = new Set(people.map((c) => c.id));
  let n = 1;
  const generated: Character[] = draft.characters.map((c) => {
    let id = c.id;
    if (peopleIds.has(id)) {
      while (taken.has(`ai-${n}`)) n++;
      id = `ai-${n}`;
      taken.add(id);
      renamed.set(c.id, id);
    }
    return { ...structuredClone(c), id, trust: initialTrust(null), registeredPersonId: null };
  });
  const characters = [...people, ...generated];
  const choices = draft.choices.map((choice) => {
    const target = choice.intent.targetCharacterId;
    const to = target === null ? undefined : renamed.get(target);
    return to === undefined ? structuredClone(choice) : { ...structuredClone(choice), intent: { ...choice.intent, targetCharacterId: to } };
  });
  return {
    state: {
      turn: 0,
      currentDate: input.startDate,
      premise: input.premise,
      protagonist: { ...structuredClone(draft.protagonist), stats: { ...INITIAL_STATS } },
      rules: structuredClone(input.rules),
      facts: structuredClone(draft.facts),
      characters,
      eventHistory: [],
      threads: [],
      bonds: initialBonds(characters, input.persona.people),
      pendingDecision: null,
      // 導入で premise は物語に出た。能力は導入では発動したと記録しない（設計書 2026-12-19 試遊2回目 4）
      premiseLastSeenTurn: 0,
      abilityLastActivatedAt: null,
    },
    choices,
  };
}

/** 2人の親しさ（組が無ければ既定値40。IDの順番によらない） */
export function getCloseness(state: WorldState, a: string, b: string): number {
  const [x, y] = bondKey(a, b);
  return state.bonds.find((bond) => bond.characterIds[0] === x && bond.characterIds[1] === y)?.closeness ?? DEFAULT_CLOSENESS;
}
