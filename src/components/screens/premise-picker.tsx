"use client";

import { useState, useSyncExternalStore } from "react";
import { useConsent } from "@/components/consent/consent-provider";
import { Button } from "@/components/ui/button";
import { Premise } from "@/contracts/schemas";
import { PREMISE_EXAMPLES, PREMISE_SHOWN_COUNT, PRIVACY_NOTICE } from "@/lib/copy";
import { createPremiseDeck } from "@/lib/premise/pick";
import { cn } from "@/lib/utils";
import { FieldError, fieldClass } from "./form-bits";

const deck = createPremiseDeck(PREMISE_EXAMPLES, PREMISE_SHOWN_COUNT);

/** 「もしも」の候補カード6枚（開くたびに候補からランダムに選ぶ）と自由入力（設計書 5.1）。カードは同意なしで選べ、自由入力は開く前に同意を求める */
export function PremisePicker({ title, hint, onChoose }: { title: string; hint?: string; onChoose: (premise: string) => void }) {
  const { ensureConsent } = useConsent();
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | undefined>();
  // 事前レンダリングとブラウザの最初の描画は先頭の6つでそろえ（食い違いを出さない）、開いたあとに選び直す
  const shown = useSyncExternalStore(deck.subscribe, deck.current, deck.initial);

  const openWriting = async () => {
    if (await ensureConsent()) setWriting(true);
  };

  const submitDraft = () => {
    const parsed = Premise.safeParse(draft);
    if (!parsed.success) return setDraftError("「もしも」を1〜200字で書いてください");
    onChoose(parsed.data);
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="font-dot text-xl">{title}</h2>
        {hint && <p className="text-sm text-accent">{hint}</p>}
      </div>
      <ol className="grid gap-3 sm:grid-cols-2">
        {shown.map((premise, i) => (
          <li key={premise}>
            <button
              type="button"
              onClick={() => onChoose(premise)}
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
  );
}
