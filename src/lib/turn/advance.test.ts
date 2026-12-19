import { describe, expect, it, vi } from "vitest";
import { ApiClientError } from "@/lib/api/client";
import { memoryStore } from "@/lib/browser-storage";
import { ConsentMissingError } from "@/lib/errors/consent-missing";
import type { TurnStreamEvent, WorldNode } from "@/lib/screen-api";
import { applyEvent, initialView, IN_PROGRESS_RETRY_DELAY_MS, runAdvance, type AdvanceView } from "./advance";
import { loadPending, newPending, savePending, type PendingAdvance } from "./pending";

type Input = { worldId: string; nodeId: string; body: unknown };
type Step = TurnStreamEvent[] | ApiClientError | DOMException | { events: TurnStreamEvent[]; thenThrow: ApiClientError };

const node = { id: "n2", worldId: "w1", narrative: "物語" } as WorldNode;
const DONE: TurnStreamEvent = { type: "done", node };
const OK: TurnStreamEvent[] = [
  { type: "simulating" },
  { type: "action_resolved", action: { summary: "走った", level: "success" } },
  { type: "narrative_delta", text: "物語" },
  DONE,
];
const inProgress = () => new ApiClientError("REQUEST_IN_PROGRESS", "処理中です", 409);

/** 呼ばれた入力を記録し、steps を順に返す偽の stream */
function fakeStream(steps: Step[]) {
  const inputs: Input[] = [];
  const stream = (input: Input) => {
    inputs.push(structuredClone(input));
    const step = steps.shift();
    return (async function* () {
      if (step === undefined) throw new Error("想定外の送信");
      if (step instanceof ApiClientError || step instanceof DOMException) throw step;
      if (Array.isArray(step)) {
        yield* step;
        return;
      }
      yield* step.events;
      throw step.thenThrow;
    })();
  };
  return { stream, inputs };
}

function pending(): PendingAdvance {
  return newPending("w1", "n1", { type: "choice", choiceId: "c1" }, "day", () => "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b");
}

function deps(stream: ReturnType<typeof fakeStream>["stream"], overrides: Partial<Parameters<typeof runAdvance>[1]> = {}) {
  const sleep = vi.fn(async (ms: number) => void ms);
  const onView = vi.fn((v: AdvanceView) => void v);
  return { sleep, onView, deps: { stream, sleep, canSend: () => true, onView, ...overrides } };
}

describe("runAdvance", () => {
  it("始める前に中断済みなら、画面を「進めている」にせず、送らずに中断を投げる（同意を確かめている間に画面を離れた）", async () => {
    const { stream, inputs } = fakeStream([OK]);
    const controller = new AbortController();
    controller.abort();
    const d = deps(stream, { signal: controller.signal });
    await expect(runAdvance(pending(), d.deps)).rejects.toMatchObject({ name: "AbortError" });
    expect(d.onView).not.toHaveBeenCalled();
    expect(inputs).toHaveLength(0);
  });

  it("REQUEST_IN_PROGRESS が2回のあと成功 → 3回送り、3回とも body が完全に同じ", async () => {
    const { stream, inputs } = fakeStream([inProgress(), inProgress(), OK]);
    const view = await runAdvance(pending(), deps(stream).deps);
    expect(view.phase).toBe("done");
    expect(view.node).toBe(node);
    expect(inputs).toHaveLength(3);
    expect(inputs[1]).toEqual(inputs[0]);
    expect(inputs[2]).toEqual(inputs[0]);
    expect(inputs[0].body).toEqual({ requestId: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b", action: { type: "choice", choiceId: "c1" }, timeSkip: "day" });
  });

  it("REQUEST_IN_PROGRESS が6回続く → 5回送り直したあと failed、sleep は 2500ms で5回", async () => {
    const { stream, inputs } = fakeStream(Array.from({ length: 6 }, inProgress));
    const d = deps(stream);
    const view = await runAdvance(pending(), d.deps);
    expect(view.phase).toBe("failed");
    expect((view.error as ApiClientError).code).toBe("REQUEST_IN_PROGRESS");
    expect(inputs).toHaveLength(6);
    expect(d.sleep).toHaveBeenCalledTimes(5);
    for (const call of d.sleep.mock.calls) expect(call).toEqual([IN_PROGRESS_RETRY_DELAY_MS]);
    expect(IN_PROGRESS_RETRY_DELAY_MS).toBe(2500);
  });

  it("REQUEST_IN_PROGRESS の待ちのあと canSend が false → 送り直さず、failed で ConsentMissingError", async () => {
    const { stream, inputs } = fakeStream([inProgress(), OK]);
    const view = await runAdvance(pending(), deps(stream, { canSend: () => false }).deps);
    expect(inputs).toHaveLength(1);
    expect(view.phase).toBe("failed");
    expect(view.error).toBeInstanceOf(ConsentMissingError);
  });

  it("待っている間に中断されたら、canSend を見ずに AbortError を投げる", async () => {
    const controller = new AbortController();
    const { stream, inputs } = fakeStream([inProgress(), OK]);
    const canSend = vi.fn(() => true);
    const run = runAdvance(pending(), deps(stream, { signal: controller.signal, canSend, sleep: async () => controller.abort() }).deps);
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(canSend).not.toHaveBeenCalled();
    expect(inputs).toHaveLength(1);
  });

  it("STREAM_INTERRUPTED → failed、物語は空、自動で送り直さない", async () => {
    const { stream, inputs } = fakeStream([
      { events: OK.slice(0, 3), thenThrow: new ApiClientError("STREAM_INTERRUPTED", "切れた", null) },
    ]);
    const view = await runAdvance(pending(), deps(stream).deps);
    expect(view.phase).toBe("failed");
    expect(view.text).toBe("");
    expect(view.outcome).toBeNull();
    expect(inputs).toHaveLength(1);
  });

  it("error イベント（AI_BUSY）→ failed、物語と結果が消え、view.error は code が AI_BUSY の ApiClientError", async () => {
    const { stream } = fakeStream([
      [OK[0], OK[1], { type: "narrative_delta", text: "途中" }, { type: "error", error: { code: "AI_BUSY", message: "混雑" } }],
    ]);
    const view = await runAdvance(pending(), deps(stream).deps);
    expect(view.phase).toBe("failed");
    expect(view.text).toBe("");
    expect(view.outcome).toBeNull();
    expect(view.error).toBeInstanceOf(ApiClientError);
    expect((view.error as ApiClientError).code).toBe("AI_BUSY");
  });

  it("手動の送り直し：error イベント・STREAM_INTERRUPTED のあと、loadPending した一式で送ると body が1回目と完全に同じ", async () => {
    const store = memoryStore();
    savePending(store, pending());
    const { stream, inputs } = fakeStream([
      [{ type: "simulating" }, { type: "error", error: { code: "AI_TIMEOUT", message: "時間切れ" } }],
      { events: [{ type: "simulating" }], thenThrow: new ApiClientError("STREAM_INTERRUPTED", "切れた", null) },
      OK,
    ]);
    for (let i = 0; i < 3; i++) {
      const loaded = loadPending(store, "w1", "n1");
      if (!loaded) throw new Error("一式が無い");
      await runAdvance(loaded, deps(stream).deps);
    }
    expect(inputs).toHaveLength(3);
    expect(inputs[1].body).toEqual(inputs[0].body);
    expect(inputs[2].body).toEqual(inputs[0].body);
  });

  it("AbortError はそのまま投げる", async () => {
    const { stream } = fakeStream([new DOMException("止めた", "AbortError")]);
    await expect(runAdvance(pending(), deps(stream).deps)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("届いたイベントごとに onView を呼ぶ", async () => {
    const { stream } = fakeStream([OK]);
    const d = deps(stream);
    await runAdvance(pending(), d.deps);
    expect(d.onView.mock.calls.length).toBeGreaterThanOrEqual(OK.length);
    expect(d.onView.mock.calls.at(-1)?.[0].phase).toBe("done");
  });
});

describe("applyEvent", () => {
  it("narrative_delta の間は tentative、done で確定し node が入る", () => {
    let view = applyEvent(initialView(), { type: "simulating" });
    expect(view.phase).toBe("running");
    view = applyEvent(view, { type: "queued", position: 2 });
    expect(view.queuedPosition).toBe(2);
    view = applyEvent(view, { type: "action_resolved", action: { summary: "走った", level: "partial" } });
    expect(view.outcome).toEqual({ summary: "走った", level: "partial" });
    view = applyEvent(view, { type: "event_selected", event: { id: "e1", title: "着信", category: "accident" } });
    expect(view.eventTitle).toBe("着信");
    view = applyEvent(view, { type: "narrative_delta", text: "あ" });
    view = applyEvent(view, { type: "narrative_delta", text: "い" });
    expect(view.text).toBe("あい");
    expect(view.tentative).toBe(true);
    view = applyEvent(view, DONE);
    expect(view.tentative).toBe(false);
    expect(view.phase).toBe("done");
    expect(view.node).toBe(node);
  });
});
