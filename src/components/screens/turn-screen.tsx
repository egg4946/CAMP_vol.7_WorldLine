"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import type { z } from "zod";
import { ErrorNotice } from "@/components/error-notice";
import { SceneView } from "@/components/pixel/scene-view";
import { BranchTree } from "@/components/turn/branch-tree";
import { CharactersPanel, RulesPanel } from "@/components/turn/characters-panel";
import { ChoiceList } from "@/components/turn/choice-list";
import { IntroCard } from "@/components/turn/intro-card";
import { MobileDock } from "@/components/turn/mobile-dock";
import { ProtagonistPanel, StatLine } from "@/components/turn/protagonist-panel";
import { StoryView } from "@/components/turn/story-view";
import { Button } from "@/components/ui/button";
import type { TimeSkip } from "@/lib/engine/schema";
import { sessionStore } from "@/lib/browser-storage";
import { formatGameDate } from "@/lib/pixel/game-date";
import { apiModeOf, getWorld, getWorldNode, type WorldDetail, type WorldNode } from "@/lib/screen-api";
import { clearTurnHandoff, loadTurnNode, peekTurnHandoff } from "@/lib/turn/handoff";
import { statDeltas, type Stats } from "@/lib/turn/stat-delta";
import { bannerFor, latestNodeIdOf } from "@/lib/turn/tree";

const introKey = (worldId: string) => `wl.introSeen.${worldId}`;

type Loaded = { node: WorldNode; prevStats: Stats | null; fromHandoff: boolean };

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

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
  const [timeSkip, setTimeSkip] = useState<z.infer<typeof TimeSkip>>("day");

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
      } catch (e) {
        if (!isAbort(e)) setError(e);
      }
    },
    [worldId, nodeId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load]);

  // 表示が確定したあとで受け渡しを消す（読むだけの peek と分ける）
  useEffect(() => {
    if (loaded?.fromHandoff) clearTurnHandoff(worldId, loaded.node.id);
  }, [loaded, worldId]);

  const openNode = (id: string) => router.push(`/worlds/${worldId}/nodes/${id}`);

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
  if (!loaded || !world) return <p className="px-4 py-10 text-center text-muted-foreground">読み込んでいます…</p>;

  const { node, prevStats } = loaded;
  const state = node.state;
  const deltas = statDeltas(prevStats, state.protagonist.stats);
  const banner = bannerFor(node.id, world.nodes);
  const latestId = world.nodes.length > 0 ? latestNodeIdOf(world.nodes) : node.id;
  const advanceUnavailable = apiModeOf("advanceWorldNode") === "unavailable";

  const closeIntro = () => {
    sessionStore().set(introKey(worldId), "1");
    setShowIntro(false);
  };

  const tree = <BranchTree nodes={world.nodes} currentId={node.id} onOpen={openNode} />;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-3 pt-4 pb-20 md:px-4 md:pb-8">
      {banner && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/50 bg-accent/10 px-3 py-2 text-sm">
          <span>{BANNER_TEXT[banner]}</span>
          <Button size="sm" variant="outline" className="font-dot" onClick={() => openNode(latestId)}>
            最新のターンへ
          </Button>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)_220px] lg:grid-cols-[240px_minmax(0,1fr)_260px]">
        <aside className="hidden self-start rounded-lg border border-border bg-card p-4 md:block">
          <ProtagonistPanel protagonist={state.protagonist} deltas={deltas} />
        </aside>

        <section className="flex min-w-0 flex-col gap-4">
          <div className="overflow-hidden rounded-lg border border-border">
            <SceneView state={state} narrative={node.narrative} />
          </div>
          <div className="flex flex-col gap-2">
            <p className="font-dot text-sm">
              <span className="text-primary">TURN {node.turn}</span>
              <span className="text-muted-foreground"> ・ {formatGameDate(state.currentDate)}</span>
            </p>
            <div className="md:hidden">
              <StatLine stats={state.protagonist.stats} deltas={deltas} />
            </div>
          </div>

          <StoryView text={node.narrative} />

          <div className="border-t border-border pt-4">
            {advanceUnavailable && <p className="mb-3 text-sm text-muted-foreground">行動して進めるのは準備中です。</p>}
            <ChoiceList
              choices={node.choices}
              pendingDecision={state.pendingDecision}
              disabled={advanceUnavailable}
              onChoose={() => {}}
              onFreeText={() => {}}
              timeSkip={timeSkip}
              onTimeSkip={setTimeSkip}
            />
          </div>
        </section>

        <aside className="hidden flex-col gap-6 self-start rounded-lg border border-border bg-card p-4 md:flex">
          <div className="flex flex-col gap-3">
            <h2 className="font-dot text-sm text-muted-foreground">登場人物</h2>
            <CharactersPanel characters={state.characters} />
          </div>
          <div className="flex flex-col gap-3">
            <h2 className="font-dot text-sm text-muted-foreground">世界のルール</h2>
            <RulesPanel rules={state.rules} />
          </div>
          <div className="flex flex-col gap-3">
            <h2 className="font-dot text-sm text-muted-foreground">分岐の木</h2>
            {tree}
          </div>
        </aside>
      </div>

      <MobileDock
        tabs={[
          { id: "protagonist", label: "主人公", content: <ProtagonistPanel protagonist={state.protagonist} deltas={deltas} /> },
          { id: "characters", label: "人物", content: <CharactersPanel characters={state.characters} /> },
          { id: "rules", label: "ルール", content: <RulesPanel rules={state.rules} /> },
          { id: "tree", label: "分岐", content: tree },
        ]}
      />

      {showIntro && <IntroCard title={world.title} state={state} onStart={closeIntro} />}
    </div>
  );
}
