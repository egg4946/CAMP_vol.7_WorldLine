"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { WalkingHero } from "@/components/pixel/walking-hero";
import { useConsent } from "@/components/consent/consent-provider";
import { Button } from "@/components/ui/button";
import { Premise } from "@/contracts/schemas";
import { ApiClientError } from "@/lib/api/client";
import { sessionStore } from "@/lib/browser-storage";
import { PREMISE_EXAMPLES, PRIVACY_NOTICE } from "@/lib/copy";
import { PREMISE_KEY } from "@/lib/persona-form";
import { getCurrentPersona, type Persona } from "@/lib/screen-api";
import { cn } from "@/lib/utils";
import { FieldError, fieldClass } from "./form-bits";

type PersonaState = { kind: "loading" } | { kind: "none" } | { kind: "found"; persona: Persona };

/** タイトル（設計書 5.1）：「もしも」を選ぶ。人物像があれば続きからも選べる */
export function TitleScreen() {
  const router = useRouter();
  const { ensureConsent } = useConsent();
  const [persona, setPersona] = useState<PersonaState>({ kind: "loading" });
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | undefined>();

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

  const openWriting = async () => {
    // 自由入力の欄は、同意の記録が無ければ開く前に同意を求める（設計書 5.0）
    if (await ensureConsent()) setWriting(true);
  };

  const submitDraft = () => {
    const parsed = Premise.safeParse(draft);
    if (!parsed.success) return setDraftError("「もしも」を1〜200字で書いてください");
    choose(parsed.data);
  };

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-4">
        <div className="relative flex h-24 items-end justify-center overflow-hidden rounded-lg border border-border bg-gradient-to-b from-[#1a2350] to-card">
          <div className="absolute inset-x-0 bottom-3 h-px bg-border" />
          <div className="relative mb-3">
            <WalkingHero scale={3} />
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

      <section className="flex flex-col gap-4">
        <h2 className="font-dot text-xl">{persona.kind === "found" ? "新しい世界線をつくる" : "もしも、○○だったら？"}</h2>
        <ol className="grid gap-3 sm:grid-cols-2">
          {PREMISE_EXAMPLES.map((premise, i) => (
            <li key={premise}>
              <button
                type="button"
                onClick={() => choose(premise)}
                className={cn(
                  "flex h-full w-full items-start gap-3 rounded-lg border border-wl-choice-border bg-wl-choice p-4 text-left transition-colors",
                  "hover:border-accent focus-visible:border-accent focus-visible:outline-none",
                )}
              >
                <span className="font-dot text-accent">{String(i + 1).padStart(2, "0")}</span>
                <span className="leading-relaxed">{premise}</span>
              </button>
            </li>
          ))}
        </ol>

        {!writing ? (
          <Button variant="outline" size="lg" className="self-start font-dot" onClick={openWriting}>
            自分で「もしも」を書く
          </Button>
        ) : (
          <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
            <label htmlFor="premise" className="font-dot text-sm">
              もしも…
            </label>
            <p className="text-xs text-accent">{PRIVACY_NOTICE}</p>
            <textarea
              id="premise"
              className={cn(fieldClass, "min-h-24 leading-relaxed")}
              maxLength={200}
              value={draft}
              autoFocus
              placeholder="例：明日から10秒間だけ時間を止められるようになる"
              onChange={(e) => {
                setDraft(e.target.value);
                setDraftError(undefined);
              }}
            />
            <FieldError message={draftError} />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{draft.length} / 200</span>
              <Button size="lg" className="font-dot" onClick={submitDraft} disabled={draft.trim() === ""}>
                これにする
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
