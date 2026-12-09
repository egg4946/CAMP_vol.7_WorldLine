"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { WalkingHero } from "@/components/pixel/walking-hero";
import { Button } from "@/components/ui/button";
import { ApiClientError } from "@/lib/api/client";
import { sessionStore } from "@/lib/browser-storage";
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

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-4">
        {/* タイトルの絵（640×256）。主人公は道の真ん中に立たせ、絵のドットの大きさに合わせて伸び縮みさせる */}
        <div className="relative aspect-[5/2] overflow-hidden rounded-lg border border-border bg-card">
          {/* eslint-disable-next-line @next/next/no-img-element -- ドット絵をぼかさないため、最適化せずにそのまま出す */}
          <img src="/scenes/title.png" alt="" className="absolute inset-0 size-full" style={{ imageRendering: "pixelated" }} />
          <div className="absolute bottom-[3%] left-1/2 w-[5%] -translate-x-1/2">
            <WalkingHero fluid />
          </div>
        </div>
      </div>

      {persona.kind === "found" && (
        <div className="flex flex-col gap-3 rounded-lg border border-primary/40 bg-card p-4">
          <p className="text-sm text-muted-foreground">おかえりなさい。</p>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" className="font-dot" onClick={() => router.push("/worlds")}>
              続きから（世界線の一覧）
            </Button>
          </div>
          <button type="button" className="self-start text-sm text-muted-foreground underline underline-offset-4" onClick={() => router.push("/start")}>
            あなたのことを直す
          </button>
        </div>
      )}

      <PremisePicker title={persona.kind === "found" ? "新しい世界線をつくる" : "もしも、○○だったら？"} onChoose={choose} />
    </div>
  );
}
