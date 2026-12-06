/**
 * 固定データの世界線（開発中だけ）。人物像は窓口が今の P の経路で読んで渡す。
 */
import type { z } from "zod";
import {
  CreateWorldRequest,
  CreateWorldSetupRequest,
  type Choice,
  type Persona,
  type PublicWorldState,
  type WorldDetail,
  type WorldNode,
  type WorldSetupProposal,
  type WorldSummary,
} from "@/contracts/schemas";
import { RELATION_LABELS } from "@/lib/copy";
import { CHOICE_LABELS, GAME_START, introNarrative, SETUP_QUESTIONS, setupRules, setupTitle } from "./fixtures";
import { notFound } from "./persona";
import { nextId, type FakeState, type FakeWorld } from "./store";

type PersonaT = z.infer<typeof Persona>;
type NodeT = z.infer<typeof WorldNode>;
type StateT = z.infer<typeof PublicWorldState>;

const INITIAL_TRUST: Record<PersonaT["people"][number]["relation"], number> = {
  family: 70,
  partner: 75,
  friend: 65,
  school_work: 50,
  senior_junior: 55,
  other: 45,
};

export function createWorldSetup(persona: PersonaT, input: z.input<typeof CreateWorldSetupRequest>): z.infer<typeof WorldSetupProposal> {
  const body = CreateWorldSetupRequest.parse(input);
  if (persona.id !== body.personaId) throw notFound("人物像が見つかりませんでした。");
  return {
    title: setupTitle(body.premise),
    premise: body.premise,
    rules: setupRules(body.premise).map((description) => ({ description })),
    questions: SETUP_QUESTIONS.map((q, i) => ({ id: `fake-question-${i + 1}`, text: q.text, options: [...q.options], allowFreeText: q.allowFreeText })),
  };
}

/** 選択肢3件（自分らしい2件・意外1件）。ターンごとに文面を変える */
export function makeChoices(state: FakeState, turn: number): z.infer<typeof Choice>[] {
  const aligned = CHOICE_LABELS.persona_aligned;
  const unexpected = CHOICE_LABELS.unexpected;
  return [
    { id: nextId(state, "choice"), label: aligned[turn % aligned.length], kind: "persona_aligned" },
    { id: nextId(state, "choice"), label: aligned[(turn + 1) % aligned.length], kind: "persona_aligned" },
    { id: nextId(state, "choice"), label: unexpected[turn % unexpected.length], kind: "unexpected" },
  ];
}

export function createWorld(state: FakeState, persona: PersonaT, input: z.input<typeof CreateWorldRequest>, now: string): z.infer<typeof WorldDetail> {
  const body = CreateWorldRequest.parse(input);
  if (persona.id !== body.personaId) throw notFound("人物像が見つかりませんでした。");

  const worldId = nextId(state, "world");
  const characters: StateT["characters"] = [
    ...persona.people.map((p) => ({
      id: `p-${p.id}`,
      name: p.nickname,
      role: RELATION_LABELS[p.relation],
      relationship: { description: p.note, recentChanges: [] },
      trust: INITIAL_TRUST[p.relation],
      registeredPersonId: p.id,
    })),
    {
      id: "npc-shiraishi",
      name: "白石",
      role: "事情を知っていそうな人",
      relationship: { description: "まだよく知らない", recentChanges: [] },
      trust: 30,
      registeredPersonId: null,
    },
  ];
  const worldState: StateT = {
    turn: 0,
    currentDate: GAME_START,
    premise: body.premise,
    protagonist: {
      occupation: persona.occupation,
      money: 30000,
      abilities: [body.premise.slice(0, 40)],
      currentGoals: ["何が起きたのかを知る"],
      stats: { stamina: 60, morale: 55, reputation: 50, mastery: 10 },
    },
    rules: body.rules.map((r, i) => ({ id: `rule-${i + 1}`, description: r.description })),
    characters,
    bonds: [],
    eventHistory: [],
    pendingDecision: null,
  };
  const root: NodeT = {
    id: nextId(state, "node"),
    worldId,
    parentId: null,
    turn: 0,
    state: worldState,
    narrative: introNarrative(body.premise, persona.occupation, persona.people.map((p) => p.nickname)),
    choices: makeChoices(state, 0),
    choiceTaken: null,
    createdAt: now,
  };
  const world: FakeWorld = { id: worldId, personaId: persona.id, title: body.title, premise: body.premise, rootNodeId: root.id, createdAt: now, updatedAt: now };
  state.worlds.push(world);
  state.nodes.push(root);
  return worldDetail(state, worldId);
}

function findWorld(state: FakeState, worldId: string): FakeWorld {
  const world = state.worlds.find((w) => w.id === worldId);
  if (!world) throw notFound("世界線が見つかりませんでした。");
  return world;
}

function nodeSummary(node: NodeT): z.infer<typeof WorldDetail>["nodes"][number] {
  const latest = node.state.eventHistory.filter((e) => e.turn === node.turn);
  const worldEvent = latest.find((e) => e.outcome === null);
  return {
    id: node.id,
    parentId: node.parentId,
    turn: node.turn,
    currentDate: node.state.currentDate,
    eventTitle: node.parentId === null ? null : (worldEvent?.title ?? latest[0]?.title ?? null),
    choiceTaken: node.choiceTaken,
    createdAt: node.createdAt,
  };
}

export function worldDetail(state: FakeState, worldId: string): z.infer<typeof WorldDetail> {
  const world = findWorld(state, worldId);
  const nodes = state.nodes.filter((n) => n.worldId === worldId).sort((a, b) => a.turn - b.turn);
  return { ...world, nodes: nodes.map(nodeSummary) };
}

export function listWorlds(state: FakeState): { worlds: z.infer<typeof WorldSummary>[] } {
  const worlds = state.worlds.map((w) => {
    const nodes = state.nodes.filter((n) => n.worldId === w.id);
    return {
      id: w.id,
      title: w.title,
      premise: w.premise,
      nodeCount: nodes.length,
      latestNodeId: nodes.at(-1)?.id ?? w.rootNodeId,
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
    };
  });
  return { worlds: worlds.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) };
}

export function findNode(state: FakeState, worldId: string, nodeId: string): NodeT {
  findWorld(state, worldId);
  const node = state.nodes.find((n) => n.worldId === worldId && n.id === nodeId);
  if (!node) throw notFound("ターンが見つかりませんでした。");
  return node;
}
