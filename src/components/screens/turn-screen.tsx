"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { useConsent, useConsentedCall } from "@/components/consent/consent-provider";
import { ErrorNotice } from "@/components/error-notice";
import { LoadingScene } from "@/components/loading-scene";
import { TourOverlay } from "@/components/guide/tour-overlay";
import { SceneView } from "@/components/pixel/scene-view";
import { AdvanceProgress } from "@/components/turn/advance-progress";
import { BranchTree } from "@/components/turn/branch-tree";
import { CharactersPanel, RulesPanel } from "@/components/turn/characters-panel";
import { ChoiceList } from "@/components/turn/choice-list";
import { IntroCard } from "@/components/turn/intro-card";
import { MobileDock } from "@/components/turn/mobile-dock";
import { ProtagonistPanel, StatLine } from "@/components/turn/protagonist-panel";
import { StoryView } from "@/components/turn/story-view";
import { TurnResultCard } from "@/components/turn/turn-result-card";
import { Button, buttonVariants } from "@/components/ui/button";
import { ApiClientError } from "@/lib/api/client";
import type { TimeSkip } from "@/lib/engine/schema";
import { loadTimeSkip, saveTimeSkip } from "@/lib/turn/time-skip-choice";
import { sessionStore } from "@/lib/browser-storage";
import { BRANCH_TREE_HELP, TOUR_LABELS } from "@/lib/copy";
import type { ErrorAction } from "@/lib/errors/describe";
import { hasSeenTour } from "@/lib/guide/tour";
import { formatGameDate } from "@/lib/pixel/game-date";
import { advanceWorldNode, apiModeOf, getWorld, getWorldNode, type WorldDetail, type WorldNode } from "@/lib/screen-api";
import { initialView, runAdvance, type AdvanceView } from "@/lib/turn/advance";
import { clearTurnHandoff, loadTurnNode, peekTurnHandoff, setTurnHandoff } from "@/lib/turn/handoff";
import { clearPending, loadPending, newPending, savePending, type PendingAdvance } from "@/lib/turn/pending";
import { createSendTracker, showPendingNotice } from "@/lib/turn/send-tracker";
import { statDeltas, trustDeltas, trustOf, type Stats, type Trust } from "@/lib/turn/stat-delta";
import { bannerFor, latestNodeIdOf } from "@/lib/turn/tree";
import { turnResultOf } from "@/lib/turn/turn-result";
import { cn } from "@/lib/utils";

const introKey = (worldId: string) => `wl.introSeen.${worldId}`;

type Loaded = { node: WorldNode; prevStats: Stats | null; prevTrust: Trust | null; fromHandoff: boolean };

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

function isConflict(error: unknown) {
  return error instanceof ApiClientError && error.code === "CONFLICT";
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const BANNER_TEXT = {
  branch_point: "過去のターンを見ています。ここから選ぶと、新しい世界線に分かれます",
  other_tip: "別の枝の先を見ています。ここから続けられます",
} as const;

/** ターン（設計書 5.5）。PCは3列、スマホは1列と下のシート */
export function TurnScreen({ worldId, nodeId }: { worldId: string; nodeId: string }) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [world, setWorld] = useState<WorldDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [showIntro, setShowIntro] = useState(false);
  // ターン画面のツアー（設計書 2026-12-09 5.7）。root は今のターン画面の外側の要素（目印はこの中だけで探す）
  const [touring, setTouring] = useState(false);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const refocusStory = useRef(false);
  // 進める時間は、同じ世界線なら前のターンで選んだものを引き継ぐ（最初の描画は読み込み中の表示なので、サーバーとずれても画面は変わらない）
  const [timeSkip, setTimeSkip] = useState<z.infer<typeof TimeSkip>>(() => loadTimeSkip(sessionStore(), worldId));
  const [view, setView] = useState<AdvanceView>(initialView);
  // このターンから送った（または再読み込み前に送っていた）入力一式。「前の行動の結果を取りに行く」に使う
  const [pending, setPending] = useState<PendingAdvance | null>(null);
  // 送り始めてから進み始めるまで（同意の確認のあいだも）。今の送信だけが解除できる（設計書 2026-12-19 試遊2回目 1）
  const [sendTracker] = useState(createSendTracker);
  const [sending, setSending] = useState(false);
  const [selectedChoiceId, setSelectedChoiceId] = useState<string | null>(null);
  const advanceAbort = useRef<AbortController | null>(null);
  const consentedCall = useConsentedCall();
  const { hasCurrentConsent } = useConsent();

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        // 受け渡しがあれば getWorldNode を呼ばない。分岐の木と最新のターンのため getWorld はいつも読む
        const [turn, detail] = await Promise.all([
          loadTurnNode(worldId, nodeId, { peek: peekTurnHandoff, fetchNode: (w, n) => getWorldNode(w, n, signal) }),
          getWorld(worldId, signal),
        ]);
        if (signal?.aborted) return;
        setLoaded(turn);
        setWorld(detail);
        setError(null);
        setShowIntro(turn.node.parentId === null && sessionStore().get(introKey(worldId)) === null);
        setPending(loadPending(sessionStore(), worldId, turn.node.id));
      } catch (e) {
        if (!isAbort(e)) setError(e);
      }
    },
    [worldId, nodeId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      // Next.js は離れたページを隠して状態を残す（Activity）。戻ってきたとき、前に進めた様子や選択を残さない
      setView(initialView());
      setSelectedChoiceId(null);
      setPending(null);
      sendTracker.reset();
      setSending(false);
      return load(controller.signal);
    });
    return () => controller.abort();
  }, [load, sendTracker]);

  // 表示が確定したあとで受け渡しを消す（読むだけの peek と分ける）
  useEffect(() => {
    if (loaded?.fromHandoff) clearTurnHandoff(worldId, loaded.node.id);
  }, [loaded, worldId]);

  // 画面を離れる（部品が外れる）ときは、進めている途中の通信を止める
  useEffect(() => () => advanceAbort.current?.abort(), []);

  // ツアーを閉じたら、物語の先頭にフォーカスを戻す。inert が外れたあと（touring が偽になった描画のあと）でないとフォーカスできない
  useEffect(() => {
    if (touring || !refocusStory.current) return;
    refocusStory.current = false;
    root?.querySelector<HTMLElement>('[data-tour="story"]')?.focus();
  }, [root, touring]);

  const openNode = (id: string) => router.push(`/worlds/${worldId}/nodes/${id}`);

  /** 保存した入力一式で送る（最初の送信・自動の送り直し・「もう一度」・再読み込み後のすべて） */
  const send = async (p: PendingAdvance, prevStats: Stats, prevTrust: Trust) => {
    advanceAbort.current?.abort();
    const controller = new AbortController();
    advanceAbort.current = controller;
    const sendId = sendTracker.start();
    setSending(true);
    try {
      const result = await consentedCall("advanceWorldNode", () =>
        runAdvance(p, {
          stream: (input, signal) => advanceWorldNode(input, signal),
          sleep,
          canSend: hasCurrentConsent,
          onView: setView,
          signal: controller.signal,
        }),
      );
      // 同意を断られたら送らない。保存した一式は残す
      if (result === "declined") return;
      if (result.phase === "done" && result.node) {
        clearPending(sessionStore(), p.requestId);
        setPending(null);
        setTurnHandoff({ worldId, node: result.node, prevStats, prevTrust });
        router.replace(`/worlds/${worldId}/nodes/${result.node.id}`);
        return;
      }
      // CONFLICT ならこの一式はもう使えない（設計書 7.2）
      if (result.phase === "failed" && isConflict(result.error)) {
        clearPending(sessionStore(), p.requestId);
        setPending(null);
      }
    } catch (e) {
      if (!isAbort(e)) setView((v) => ({ ...v, phase: "failed", text: "", outcome: null, eventTitle: null, tentative: false, error: e }));
    } finally {
      // 成功・失敗・同意を断った・中断のどれでも。古い送信の終わりは、新しい送信の表示を解除しない
      if (sendTracker.finish(sendId)) setSending(false);
    }
  };

  if (error !== null) {
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-10">
        <ErrorNotice
          error={error}
          place="turn"
          onAction={(a) => {
            if (a === "go_worlds") router.push("/worlds");
            else if (a === "reload_page") window.location.reload();
            else void load();
          }}
        />
      </div>
    );
  }
  if (!loaded || !world) return <LoadingScene message="物語を読み込んでいます…" />;

  const { node, prevStats, prevTrust } = loaded;
  const state = node.state;
  const deltas = statDeltas(prevStats, state.protagonist.stats);
  const trustChanges = trustDeltas(prevTrust, state.characters);
  const result = turnResultOf(state, node.choiceTaken);
  const banner = bannerFor(node.id, world.nodes);
  const latestId = world.nodes.length > 0 ? latestNodeIdOf(world.nodes) : node.id;
  const advanceUnavailable = apiModeOf("advanceWorldNode") === "unavailable";

  const choose = (action: PendingAdvance["action"]) => {
    // 別の行動を選んだら、新しい requestId の新しい一式。送る前に保存する
    const p = newPending(worldId, node.id, action, timeSkip);
    savePending(sessionStore(), p);
    setPending(p);
    setSelectedChoiceId(action.type === "choice" ? action.choiceId : null);
    void send(p, state.protagonist.stats, trustOf(state.characters));
  };

  /** 保存した一式を、押したときに読み直して送る（画面に残った古い一式は使わない） */
  const resend = () => {
    const p = loadPending(sessionStore(), worldId, node.id);
    setPending(p);
    if (p) void send(p, state.protagonist.stats, trustOf(state.characters));
    else setView(initialView());
  };

  const onAdvanceError = (action: ErrorAction) => {
    // 「もう一度」（入力エラーの共通の再試行・設計書 8）も、保存した一式を送り直す
    if (action === "retry_same_request" || action === "retry") resend();
    else if (action === "choose_again") {
      // 選び直し：ターンを読み直す。選んでいた行動と書いた文は残す
      setView(initialView());
      void load();
    } else if (action === "go_worlds") router.push("/worlds");
    else if (action === "reload_page") window.location.reload();
    else setView(initialView());
  };

  const running = view.phase === "running" || view.phase === "done";

  const closeIntro = () => {
    sessionStore().set(introKey(worldId), "1");
    setShowIntro(false);
    if (!hasSeenTour()) setTouring(true);
  };

  const closeTour = () => {
    refocusStory.current = true;
    setTouring(false);
  };

  const tree = <BranchTree nodes={world.nodes} currentId={node.id} onOpen={openNode} />;

  return (
    <div ref={setRoot} inert={touring} className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-3 pt-4 pb-20 md:px-4 md:pb-8">
      {/* 上の帯：トップと世界線の一覧へ戻る（展示で次の人に交代するときにも使う） */}
      <header className="flex items-center gap-3">
        <Link href="/" className="shrink-0 font-dot text-xs tracking-widest text-muted-foreground hover:text-foreground">
          WORLDLINE
        </Link>
        <p className="min-w-0 flex-1 truncate font-dot text-sm text-foreground/80">{world.title}</p>
        <nav className="flex shrink-0 gap-2">
          <Link href="/worlds" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "font-dot")}>
            世界線の一覧
          </Link>
          <Link href="/" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "font-dot")}>
            トップへ
          </Link>
        </nav>
      </header>

      {banner && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/50 bg-accent/10 px-3 py-2 text-sm">
          <span>{BANNER_TEXT[banner]}</span>
          <Button size="sm" variant="outline" className="font-dot" onClick={() => openNode(latestId)}>
            最新のターンへ
          </Button>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)_220px] lg:grid-cols-[240px_minmax(0,1fr)_260px]">
        <aside data-tour="stats-panel" className="hidden self-start rounded-lg border border-border bg-card p-4 md:block">
          <ProtagonistPanel protagonist={state.protagonist} deltas={deltas} />
        </aside>

        <section className="flex min-w-0 flex-col gap-4">
          {/* 物語（場面の絵・TURN の行・本文）。ツアーの終わりには、ここの先頭にフォーカスを戻す */}
          <div data-tour="story" tabIndex={-1} className="flex flex-col gap-4 outline-none">
            <div className="overflow-hidden rounded-lg border border-border">
              <SceneView state={state} narrative={node.narrative} />
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-dot text-sm">
                  <span className="text-primary">TURN {node.turn}</span>
                  <span className="text-muted-foreground"> ・ {formatGameDate(state.currentDate)}</span>
                </p>
                {!showIntro && (
                  <Button variant="outline" size="sm" className="font-dot" onClick={() => setTouring(true)}>
                    {TOUR_LABELS.replay}
                  </Button>
                )}
              </div>
              <div data-tour="stats-line" className="md:hidden">
                <StatLine stats={state.protagonist.stats} deltas={deltas} />
              </div>
            </div>

            {result && <TurnResultCard key={node.id} result={result} deltas={deltas} trust={trustChanges} characters={state.characters} />}
            <StoryView text={node.narrative} />
          </div>

          <AdvanceProgress view={view} />

          <div className="flex flex-col gap-3 border-t border-border pt-4">
            {advanceUnavailable && <p className="text-sm text-muted-foreground">行動して進めるのは準備中です。</p>}
            {!advanceUnavailable && showPendingNotice({ pending: pending !== null, phase: view.phase, sending }) && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/50 bg-accent/10 p-3 text-sm">
                <span className="flex-1">前に選んだ行動の結果が、まだ届いていません。</span>
                <Button size="sm" className="font-dot" onClick={resend}>
                  前の行動の結果を取りに行く
                </Button>
              </div>
            )}
            {view.phase === "failed" && view.error !== null && <ErrorNotice error={view.error} place="turn" onAction={onAdvanceError} />}
            {/* 進めているあいだは隠す（外すと、自分で書いた文が消える。失敗したら同じ文で選び直せるように残す） */}
            <div className={running ? "hidden" : "contents"}>
              <ChoiceList
                choices={node.choices}
                pendingDecision={state.pendingDecision}
                disabled={advanceUnavailable || running || sending}
                selectedChoiceId={selectedChoiceId}
                onChoose={(choiceId) => choose({ type: "choice", choiceId })}
                onFreeText={(text) => choose({ type: "free_text", text })}
                timeSkip={timeSkip}
                onTimeSkip={(skip) => {
                  setTimeSkip(skip);
                  saveTimeSkip(sessionStore(), worldId, skip);
                }}
              />
            </div>
          </div>
        </section>

        <aside className="hidden flex-col gap-6 self-start rounded-lg border border-border bg-card p-4 md:flex">
          <div className="flex flex-col gap-3">
            <h2 className="font-dot text-sm text-muted-foreground">登場人物</h2>
            <CharactersPanel characters={state.characters} trustDeltas={trustChanges} />
          </div>
          <div className="flex flex-col gap-3">
            <h2 className="font-dot text-sm text-muted-foreground">世界のルール</h2>
            <RulesPanel rules={state.rules} />
          </div>
          <div data-tour="tree-panel" className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <h2 className="font-dot text-sm text-muted-foreground">分岐の木</h2>
              <p className="text-[11px] leading-snug text-muted-foreground">{BRANCH_TREE_HELP}</p>
            </div>
            {tree}
          </div>
        </aside>
      </div>

      <MobileDock
        tabs={[
          { id: "protagonist", label: "主人公", content: <ProtagonistPanel protagonist={state.protagonist} deltas={deltas} /> },
          { id: "characters", label: "人物", content: <CharactersPanel characters={state.characters} trustDeltas={trustChanges} /> },
          { id: "rules", label: "ルール", content: <RulesPanel rules={state.rules} /> },
          {
            id: "tree",
            label: "分岐",
            tourId: "tree-dock",
            content: (
              <>
                <p className="text-xs text-muted-foreground">{BRANCH_TREE_HELP}</p>
                {tree}
              </>
            ),
          },
        ]}
      />

      {showIntro && <IntroCard title={world.title} state={state} onStart={closeIntro} />}
      {touring && root && <TourOverlay root={root} onClose={closeTour} />}
    </div>
  );
}
