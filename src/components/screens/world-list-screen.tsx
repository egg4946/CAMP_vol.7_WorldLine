"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ErrorNotice } from "@/components/error-notice";
import { Button } from "@/components/ui/button";
import { sessionStore } from "@/lib/browser-storage";
import { PREMISE_KEY } from "@/lib/persona-form";
import { listWorlds, type WorldSummary } from "@/lib/screen-api";
import { SETUP_DRAFT_KEY } from "@/lib/setup-draft";
import { Panel } from "./form-bits";

function formatPlayedAt(iso: string): string {
  return new Date(iso).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** 世界線の一覧（設計書 5.6） */
export function WorldListScreen() {
  const router = useRouter();
  const [worlds, setWorlds] = useState<WorldSummary[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await listWorlds(signal);
      setWorlds(result.worlds);
      setError(null);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setError(e);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load]);

  const createNew = () => {
    sessionStore().remove(PREMISE_KEY);
    sessionStore().remove(SETUP_DRAFT_KEY);
    router.push("/worlds/new");
  };

  if (error !== null) {
    return <ErrorNotice error={error} place="other" onAction={(a) => (a === "reload_page" ? window.location.reload() : void load())} />;
  }
  if (worlds === null) return <p className="text-muted-foreground">読み込んでいます…</p>;

  return (
    <div className="flex flex-col gap-6">
      <Button size="lg" className="self-start font-dot" onClick={createNew}>
        新しい世界線をつくる
      </Button>
      {worlds.length === 0 ? (
        <Panel>
          <p className="leading-relaxed text-muted-foreground">まだ世界線がありません。「新しい世界線をつくる」から始めましょう。</p>
        </Panel>
      ) : (
        <ul className="flex flex-col gap-3">
          {worlds.map((w) => (
            <li key={w.id}>
              <Panel className="flex flex-col gap-3">
                <div className="flex flex-col gap-1">
                  <h2 className="font-dot text-lg">{w.title}</h2>
                  <p className="text-sm leading-relaxed text-muted-foreground">{w.premise}</p>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span>
                    ターン数 <span className="font-dot text-primary">{w.nodeCount}</span>
                  </span>
                  <span>最後に遊んだ日時 {formatPlayedAt(w.updatedAt)}</span>
                </div>
                <Button size="lg" className="self-end font-dot" onClick={() => router.push(`/worlds/${w.id}/nodes/${w.latestNodeId}`)}>
                  続きから
                </Button>
              </Panel>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
