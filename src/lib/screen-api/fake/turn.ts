/**
 * 固定データのターンの進行（開発中だけ）。本物と同じ順番で、少しずつ待ちを入れて流す。
 */
import type { z } from "zod";
import { ERROR_STATUS } from "@/contracts/errors";
import { AdvanceRequest, type TurnStreamEvent, type WorldNode } from "@/contracts/schemas";
import { ApiClientError } from "@/lib/api/client";
import type { KeyValueStore } from "@/lib/browser-storage";
import type { FakeErrorCode } from "../fake-error";
import { addGameTime, hashOf, NARRATIVE_LINES, STREAM_EVENTS } from "./fixtures";
import { findNode, makeChoices } from "./world";
import { loadState, nextId, saveState } from "./store";

type EventT = z.infer<typeof TurnStreamEvent>;
type NodeT = z.infer<typeof WorldNode>;
type Level = "success" | "partial" | "failure";

const PRE_STREAM: ReadonlySet<FakeErrorCode> = new Set([
  "REQUEST_IN_PROGRESS",
  "CONFLICT",
  "NOT_FOUND",
  "VALIDATION_ERROR",
  "INVALID_REQUEST",
  "INVALID_RESPONSE",
  "NETWORK_ERROR",
]);
const IN_STREAM = new Set(["AI_BUSY", "AI_UNAVAILABLE", "AI_TIMEOUT", "AI_INVALID_OUTPUT", "INTERNAL_ERROR"] as const);
type InStreamCode = typeof IN_STREAM extends Set<infer T> ? T : never;

const DELTA_WAIT_MS = 120;
const STEP_WAIT_MS = 400;

export function fakeErrorOf(code: FakeErrorCode): ApiClientError {
  const status = code in ERROR_STATUS ? ERROR_STATUS[code as keyof typeof ERROR_STATUS] : null;
  return new ApiClientError(code === "DONE_LOST" ? "STREAM_INTERRUPTED" : code, `（固定データ）わざと起こしたエラーです：${code}`, status);
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export async function* fakeAdvance(
  deps: { session: KeyValueStore; sleep: (ms: number) => Promise<void>; now: () => string; signal?: AbortSignal; fakeError: FakeErrorCode | null },
  input: { worldId: string; nodeId: string; body: z.input<typeof AdvanceRequest> },
): AsyncGenerator<EventT> {
  const { session, sleep, signal, fakeError } = deps;
  const wait = async (ms: number) => {
    await sleep(ms);
    signal?.throwIfAborted();
  };
  signal?.throwIfAborted();
  if (fakeError !== null && PRE_STREAM.has(fakeError)) throw fakeErrorOf(fakeError);

  const body = AdvanceRequest.parse(input.body);
  const content = JSON.stringify({ action: body.action, timeSkip: body.timeSkip });
  const state = loadState(session);
  const parent = findNode(state, input.worldId, input.nodeId);

  const saved = state.requests.find((r) => r.worldId === input.worldId && r.parentId === parent.id && r.requestId === body.requestId);
  if (saved) {
    if (saved.content !== content) throw new ApiClientError("CONFLICT", "同じ requestId で内容が違います。", 409);
    yield { type: "done", node: findNode(state, input.worldId, saved.nodeId) };
    return;
  }

  let actionLabel: string;
  let choiceTaken: NodeT["choiceTaken"];
  if (body.action.type === "choice") {
    const choiceId = body.action.choiceId;
    const choice = parent.choices.find((c) => c.id === choiceId);
    if (!choice) throw new ApiClientError("CONFLICT", "その選択肢はこのターンにありません。", 409);
    actionLabel = choice.label;
    choiceTaken = { type: "choice", choiceId: choice.id, label: choice.label };
  } else {
    actionLabel = body.action.text;
    choiceTaken = { type: "free_text", text: body.action.text };
  }

  yield { type: "simulating" };
  await wait(STEP_WAIT_MS);

  const seed = hashOf(body.requestId);
  const level: Level = (["success", "success", "partial", "failure"] as const)[seed % 4];
  yield { type: "action_resolved", action: { summary: actionLabel, level } };
  await wait(STEP_WAIT_MS);

  if (fakeError !== null && IN_STREAM.has(fakeError as InStreamCode)) {
    yield { type: "error", error: { code: fakeError as InStreamCode, message: `（固定データ）わざと起こしたエラーです：${fakeError}` } };
    return;
  }

  const turn = parent.turn + 1;
  const worldEvent = turn % 3 === 0 ? { id: nextId(state, "event"), ...STREAM_EVENTS[seed % STREAM_EVENTS.length] } : null;
  if (worldEvent) {
    yield { type: "event_selected", event: worldEvent };
    await wait(STEP_WAIT_MS);
  }

  const count = 6 + (seed % 5);
  const deltas: string[] = [];
  for (let i = 0; i < count; i++) {
    const text = (i === 0 ? "" : "\n\n") + NARRATIVE_LINES[(seed + i) % NARRATIVE_LINES.length];
    deltas.push(text);
    yield { type: "narrative_delta", text };
    await wait(DELTA_WAIT_MS);
    if (fakeError === "STREAM_INTERRUPTED" && deltas.length === 2) throw fakeErrorOf("STREAM_INTERRUPTED");
  }

  // ここまで来たら保存する（中断されていたら保存しない）
  signal?.throwIfAborted();
  const latest = loadState(session);
  const currentDate = addGameTime(parent.state.currentDate, body.timeSkip);
  const stats = parent.state.protagonist.stats;
  const delta = (key: string) => (hashOf(body.requestId + key) % 11) - 5;
  const eventHistory = [
    ...parent.state.eventHistory,
    {
      id: `action-t${turn}`,
      turn,
      at: currentDate,
      title: actionLabel.slice(0, 40),
      summary: actionLabel,
      category: "protagonist" as const,
      causeEventIds: [],
      outcome: level,
    },
    ...(worldEvent
      ? [{ id: worldEvent.id, turn, at: currentDate, title: worldEvent.title, summary: worldEvent.title, category: worldEvent.category, causeEventIds: [], outcome: null }]
      : []),
  ];
  latest.seq = Math.max(latest.seq, state.seq);
  const node: NodeT = {
    id: nextId(latest, "node"),
    worldId: parent.worldId,
    parentId: parent.id,
    turn,
    state: {
      ...parent.state,
      turn,
      currentDate,
      protagonist: {
        ...parent.state.protagonist,
        stats: {
          stamina: clamp(stats.stamina + delta("stamina")),
          morale: clamp(stats.morale + delta("morale")),
          reputation: clamp(stats.reputation + delta("reputation")),
          mastery: clamp(stats.mastery + delta("mastery")),
        },
      },
      eventHistory,
      pendingDecision: null,
    },
    narrative: deltas.join(""),
    choices: makeChoices(latest, turn),
    choiceTaken,
    createdAt: deps.now(),
  };
  latest.nodes.push(node);
  latest.requests.push({ worldId: parent.worldId, parentId: parent.id, requestId: body.requestId, content, nodeId: node.id });
  latest.worlds = latest.worlds.map((w) => (w.id === parent.worldId ? { ...w, updatedAt: node.createdAt } : w));
  saveState(session, latest);

  if (fakeError === "DONE_LOST") throw fakeErrorOf("DONE_LOST");
  yield { type: "done", node };
}
