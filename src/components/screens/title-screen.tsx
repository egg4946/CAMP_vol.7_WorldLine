"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useState } from "react";
import { GuideNote } from "@/components/guide/guide-note";
import { WalkingHero } from "@/components/pixel/walking-hero";
import { Button } from "@/components/ui/button";
import { ApiClientError } from "@/lib/api/client";
import { sessionStore } from "@/lib/browser-storage";
import { GAME_ABOUT, GAME_DURATION, PREMISE_PICK_HINT } from "@/lib/copy";
import { SETUP_STEPS } from "@/lib/guide/steps";
import { PREMISE_KEY } from "@/lib/persona-form";
import { getCurrentPersona, type Persona } from "@/lib/screen-api";
import { PremisePicker } from "./premise-picker";

type PersonaState = { kind: "loading" } | { kind: "none" } | { kind: "found"; persona: Persona };

/** タイトル（設計書 5.1）：「もしも」を選ぶ。人物像があれば続きからも選べる */
export function TitleScreen() {
  const router = useRouter();
  const [persona, setPersona] = useState<PersonaState>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    getCurrentPersona(controller.signal)
      .then((p) => setPersona({ kind: "found", persona: p }))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // NOT_FOUND は初めての人。ほかのエラーでも、ここでは初めての人として進める（/start で改めて読む）
        if (error instanceof ApiClientError && error.code !== "NOT_FOUND") console.warn("人物像を読めませんでした", error.code);
        setPersona({ kind: "none" });
      });
    return () => controller.abort();
  }, []);

  const choose = (premise: string) => {
    sessionStore().set(PREMISE_KEY, premise);
    router.push(persona.kind === "found" ? "/worlds/new" : "/start");
  };

  // 「あなたのことを直す」からは、前の「もしも」を持ち越さない（直したあとに選び直す）
  const editProfile = () => {
    sessionStore().remove(PREMISE_KEY);
    router.push("/start");
  };

  // 広い画面では、絵と説明を左に、「もしも」の選択肢を右に並べる（最初の画面で、何を押せばよいかが見えるように）
  return (
    <div className="flex flex-col gap-10 lg:grid lg:grid-cols-2 lg:items-start lg:gap-12">
      <div className="flex flex-col gap-4">
        {/* タイトルの絵（640×256）。主人公は道の真ん中に立たせ、絵のドットの大きさに合わせて伸び縮みさせる */}
        <div className="relative aspect-[5/2] overflow-hidden rounded-lg border border-border bg-card">
          {/* eslint-disable-next-line @next/next/no-img-element -- ドット絵をぼかさないため、最適化せずにそのまま出す */}
          <img src="/scenes/title.png" alt="" className="absolute inset-0 size-full" style={{ imageRendering: "pixelated" }} />
          <div className="absolute bottom-[3%] left-1/2 w-[5%] -translate-x-1/2">
            <WalkingHero fluid />
          </div>
        </div>

        {/* このゲームについて（設計書 2026-12-09 5.2）。何をするゲームかと、全体の流れ */}
        <GuideNote>
          <p className="font-dot text-accent">このゲームについて</p>
          {GAME_ABOUT.map((line) => (
            <p key={line}>{line}</p>
          ))}
          <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <span>もしもを選ぶ</span>
            {SETUP_STEPS.map((step, i) => (
              <Fragment key={step.id}>
                <span aria-hidden>→</span>
                <span>
                  {"①②③④"[i]} {step.label}
                </span>
              </Fragment>
            ))}
            <span className="ml-auto">{GAME_DURATION}</span>
          </p>
        </GuideNote>
      </div>

      <div className="flex flex-col gap-10 lg:gap-6">
        {persona.kind === "found" && (
          <div className="flex flex-col gap-3 rounded-lg border border-primary/40 bg-card p-4">
            <p className="text-sm text-muted-foreground">おかえりなさい。</p>
            <div className="flex flex-wrap gap-3">
              <Button size="lg" className="font-dot" onClick={() => router.push("/worlds")}>
                続きから（世界線の一覧）
              </Button>
            </div>
            <button type="button" className="self-start text-sm text-muted-foreground underline underline-offset-4" onClick={editProfile}>
              あなたのことを直す
            </button>
          </div>
        )}

        <PremisePicker title={persona.kind === "found" ? "新しい世界線をつくる" : "もしも、○○だったら？"} hint={PREMISE_PICK_HINT} onChoose={choose} />
      </div>
    </div>
  );
}
