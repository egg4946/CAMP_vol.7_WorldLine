"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useConsent, useConsentedCall } from "@/components/consent/consent-provider";
import { ErrorNotice } from "@/components/error-notice";
import { LoadingScene } from "@/components/loading-scene";
import { Button } from "@/components/ui/button";
import type { PersonaFactCategory } from "@/lib/engine/schema";
import type { z } from "zod";
import { FACT_CATEGORY_LABELS, INFER_EMPTY_NOTICE, PRIVACY_NOTICE } from "@/lib/copy";
import { factCandidates, isUnknownCreationResult } from "@/lib/errors/creation";
import type { ErrorAction } from "@/lib/errors/describe";
import { createLatestRequest } from "@/lib/latest-request";
import {
  createPersonaFact,
  getCurrentPersona,
  inferPersonaFacts,
  updatePersonaFact,
  type Persona,
  type PersonaFact,
} from "@/lib/screen-api";
import { cn } from "@/lib/utils";
import { Chip, FieldError, fieldClass, Panel } from "./form-bits";

type Category = z.infer<typeof PersonaFactCategory>;
const CATEGORIES = Object.keys(FACT_CATEGORY_LABELS) as Category[];

type FactBody = { action: "confirm" } | { action: "reject" } | { action: "edit"; content: string };

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

/** AIが理解したあなた（設計書 5.3） */
export function MeScreen() {
  const router = useRouter();
  const consentedCall = useConsentedCall();
  const [persona, setPersona] = useState<Persona | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  // full：来たときの最初の推測（全面の待ち表示）。inline：「もう一度推測する」（一覧と書きかけの内容は外さない）
  const [inferring, setInferring] = useState<"full" | "inline" | null>(null);
  const [inferDeclined, setInferDeclined] = useState(false);
  const [inferError, setInferError] = useState<unknown>(null);
  // 推測が終わったのに項目が1件も無いとき、「まだ項目がありません」ではなく、そう伝える
  const [inferredEmpty, setInferredEmpty] = useState(false);
  // 推測は最新の1件だけを生かす。手動（もう一度推測する）でも、画面を離れたら止め、遅れて返った結果は反映しない
  const [latest] = useState(createLatestRequest);
  // この画面で「違う」と答えた項目。下の折りたたみへすぐ移さず、その場に残して戻せるようにする
  const [justRejected, setJustRejected] = useState<ReadonlySet<string>>(() => new Set());

  const runInfer = useCallback(
    async (personaId: string, show: "full" | "inline" = "inline") => {
      const signal = latest.start();
      setInferError(null);
      setInferredEmpty(false);
      setInferring(show);
      try {
        const result = await consentedCall("inferPersonaFacts", () => inferPersonaFacts(personaId, signal));
        if (signal.aborted) return;
        if (result === "declined") return setInferDeclined(true);
        setInferDeclined(false);
        setPersona(result);
        setInferredEmpty(result.facts.every((f) => f.status === "rejected"));
      } catch (error) {
        if (!signal.aborted && !isAbort(error)) setInferError(error);
      } finally {
        // 新しい推測に置き換わった・画面を離れたときは、待ち表示をそちらに任せる
        if (!signal.aborted) setInferring(null);
      }
    },
    [consentedCall, latest],
  );

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setInferring(null);
      setJustRejected(new Set());
      try {
        const p = await getCurrentPersona(signal);
        if (signal?.aborted) return;
        setPersona(p);
        setLoadError(null);
        // AIの推測が1つも無ければ、来たときに推測する（同意が無ければ、ここで同意を求める）
        if (!p.facts.some((f) => f.source === "ai_inference")) await runInfer(p.id, "full");
      } catch (error) {
        if (!isAbort(error)) setLoadError(error);
      }
    },
    [runInfer],
  );

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => {
      controller.abort();
      latest.abort();
    };
  }, [load, latest]);

  const replaceFact = (fact: PersonaFact) => {
    if (fact.status === "rejected") setJustRejected((ids) => new Set(ids).add(fact.id));
    setPersona((p) => (p ? { ...p, facts: p.facts.some((f) => f.id === fact.id) ? p.facts.map((f) => (f.id === fact.id ? fact : f)) : [...p.facts, fact] } : p));
  };

  if (loadError !== null) {
    return (
      <ErrorNotice
        error={loadError}
        place="persona"
        onAction={(a) => {
          if (a === "go_start") router.push("/start");
          else if (a === "reload_page") window.location.reload();
          else void load();
        }}
      />
    );
  }
  if (!persona || inferring === "full") return <LoadingScene message="AIがあなたを読み取っています…" />;

  const visible = persona.facts.filter((f) => f.status !== "rejected" || justRejected.has(f.id));
  const rejected = persona.facts.filter((f) => f.status === "rejected" && !justRejected.has(f.id));

  return (
    <div className="flex flex-col gap-8">
      {inferring === "inline" && (
        <p className="text-sm text-muted-foreground" role="status">
          AIがあなたを読み取っています…（書きかけの内容はそのまま残ります）
        </p>
      )}
      {inferDeclined && (
        <Panel className="flex flex-col gap-3">
          <p className="text-sm leading-relaxed">同意していただければ、AIがあなたのことを推測します。</p>
          <Button size="lg" className="self-start font-dot" onClick={() => void runInfer(persona.id)}>
            推測する
          </Button>
        </Panel>
      )}
      {inferError !== null && <ErrorNotice error={inferError} place="other" onAction={(a) => (a === "reload_page" ? window.location.reload() : void runInfer(persona.id))} />}

      {CATEGORIES.map((category) => {
        const facts = visible.filter((f) => f.category === category);
        if (facts.length === 0) return null;
        return (
          <section key={category} className="flex flex-col gap-3">
            <h2 className="font-dot text-base text-muted-foreground">{FACT_CATEGORY_LABELS[category]}</h2>
            <ul className="flex flex-col gap-2">
              {facts.map((fact) => (
                <FactCard key={fact.id} personaId={persona.id} fact={fact} onChanged={replaceFact} />
              ))}
            </ul>
          </section>
        );
      })}

      {visible.every((f) => f.status === "rejected") && !inferDeclined && (
        <p className="text-muted-foreground">{inferredEmpty ? INFER_EMPTY_NOTICE : "まだ項目がありません。"}</p>
      )}

      {rejected.length > 0 && (
        <details className="rounded-lg border border-border bg-card/60 p-4">
          <summary className="cursor-pointer text-sm text-muted-foreground">違うと答えた項目（物語には使いません）</summary>
          <ul className="mt-3 flex flex-col gap-1 text-sm text-muted-foreground line-through">
            {rejected.map((f) => (
              <li key={f.id}>{f.content}</li>
            ))}
          </ul>
        </details>
      )}

      <AddFact personaId={persona.id} onAdded={replaceFact} onReloaded={setPersona} />

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-6">
        <Button variant="outline" size="lg" className="font-dot" disabled={inferring !== null} onClick={() => void runInfer(persona.id)}>
          {inferring === "inline" ? "推測しています…" : "もう一度推測する"}
        </Button>
        <Button size="lg" className="h-11 px-6 font-dot text-base" onClick={() => router.push("/worlds/new")}>
          この内容で進む
        </Button>
      </div>
    </div>
  );
}

function FactCard({ personaId, fact, onChanged }: { personaId: string; fact: PersonaFact; onChanged: (f: PersonaFact) => void }) {
  const { ensureConsent } = useConsent();
  const consentedCall = useConsentedCall();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(fact.content);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [lastBody, setLastBody] = useState<FactBody | null>(null);
  const sending = busy ? lastBody?.action : undefined;

  const send = async (body: FactBody) => {
    setError(null);
    setBusy(true);
    setLastBody(body);
    try {
      const result = await consentedCall("updatePersonaFact", () => updatePersonaFact(personaId, fact.id, body));
      if (result === "declined") return;
      onChanged(result);
      setEditing(false);
    } catch (e) {
      if (!isAbort(e)) setError(e);
    } finally {
      setBusy(false);
    }
  };

  const openEdit = async () => {
    if (await ensureConsent()) {
      setDraft(fact.content);
      setEditing(true);
    }
  };

  const onAction = (action: ErrorAction) => {
    if (action === "reload_page") return window.location.reload();
    if (action === "retry" && lastBody) void send(lastBody);
  };

  const rejected = fact.status === "rejected";

  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-lg border bg-card p-4 transition-colors",
        fact.status === "confirmed" && "border-primary/40",
        fact.status === "unconfirmed" && "border-border",
        rejected && "border-dashed border-border bg-card/40",
      )}
    >
      <div className="flex items-start gap-3">
        <p className={cn("flex-1 leading-relaxed", rejected && "text-muted-foreground line-through")}>{fact.content}</p>
        {fact.status === "confirmed" && (
          <span className="font-dot text-sm text-primary" aria-hidden>
            ✓
          </span>
        )}
      </div>
      <p className={cn("text-xs", fact.status === "confirmed" ? "text-primary" : "text-muted-foreground")}>{factStatusLabel(fact)}</p>
      {editing ? (
        <div className="flex flex-col gap-2">
          <textarea className={cn(fieldClass, "min-h-20")} value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} autoFocus />
          <FieldError message={draft.trim().length === 0 ? "1〜200字で書いてください" : undefined} />
          <div className="flex gap-2">
            <Button size="sm" className="font-dot" disabled={busy || draft.trim().length === 0} onClick={() => void send({ action: "edit", content: draft })}>
              {sending === "edit" ? "保存しています…" : "保存"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              やめる
            </Button>
          </div>
        </div>
      ) : fact.status === "unconfirmed" ? (
        // 3つとも同じ枠線のボタンにする（「合ってる」だけを塗ると、選択済みに見える）
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" className="font-dot" disabled={busy} onClick={() => void send({ action: "confirm" })}>
            {sending === "confirm" ? "送っています…" : "合ってる"}
          </Button>
          <Button size="sm" variant="outline" className="font-dot" disabled={busy} onClick={() => void send({ action: "reject" })}>
            {sending === "reject" ? "送っています…" : "違う"}
          </Button>
          <Button size="sm" variant="outline" className="font-dot" disabled={busy} onClick={() => void openEdit()}>
            直す
          </Button>
        </div>
      ) : (
        rejected && (
          <Button size="sm" variant="ghost" className="self-start font-dot" disabled={busy} onClick={() => void send({ action: "confirm" })}>
            {sending === "confirm" ? "送っています…" : "やっぱり合ってる"}
          </Button>
        )
      )}
      {error !== null && <ErrorNotice error={error} place="other" onAction={onAction} />}
    </li>
  );
}

/** 項目の下に出す、誰が書いたか・どう答えたか */
function factStatusLabel(fact: PersonaFact): string {
  if (fact.status === "rejected") return "違うと答えました（物語には使いません）";
  if (fact.source === "user") return "あなたが書いた";
  return fact.status === "confirmed" ? "AIの推測・合ってると答えました" : "AIの推測";
}

type AddUnknown = { kind: "checking" } | { kind: "found"; facts: PersonaFact[] } | { kind: "not_confirmed" };

function AddFact({
  personaId,
  onAdded,
  onReloaded,
}: {
  personaId: string;
  onAdded: (f: PersonaFact) => void;
  onReloaded: (p: Persona) => void;
}) {
  const { ensureConsent } = useConsent();
  const consentedCall = useConsentedCall();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category>("daily");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [unknown, setUnknown] = useState<AddUnknown | null>(null);

  const openForm = async () => {
    if (await ensureConsent()) setOpen(true);
  };

  const checkCreated = async (sent: string) => {
    setUnknown({ kind: "checking" });
    try {
      // 結果不明のあとは、読み直した人物像で同じ内容の項目を探す
      const reloaded = await getCurrentPersona();
      onReloaded(reloaded);
      const found = factCandidates(reloaded, sent);
      setUnknown(found.length > 0 ? { kind: "found", facts: found } : { kind: "not_confirmed" });
    } catch {
      setUnknown({ kind: "not_confirmed" });
    }
  };

  /** 結果不明のあいだは、警告つきの「作り直す」（recreate）からだけ送り直す */
  const submit = async (recreate = false) => {
    if (unknown !== null && !recreate) return;
    setError(null);
    setUnknown(null);
    setBusy(true);
    const sent = content;
    try {
      const result = await consentedCall("createPersonaFact", () => createPersonaFact(personaId, { category, content: sent }));
      if (result === "declined") return;
      onAdded(result);
      setContent("");
      setOpen(false);
    } catch (e) {
      if (isAbort(e)) return;
      if (isUnknownCreationResult(e)) void checkCreated(sent);
      else setError(e);
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Button variant="outline" size="lg" className="self-start font-dot" onClick={() => void openForm()}>
        ＋ 自分で書き足す
      </Button>
    );
  }

  return (
    <Panel className="flex flex-col gap-3">
      <p className="text-xs text-accent">{PRIVACY_NOTICE}</p>
      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((c) => (
          <Chip key={c} selected={category === c} onClick={() => setCategory(c)}>
            {FACT_CATEGORY_LABELS[c]}
          </Chip>
        ))}
      </div>
      <textarea
        className={cn(fieldClass, "min-h-20")}
        value={content}
        maxLength={200}
        placeholder="例：朝は弱いけど、夜は集中できる"
        aria-label="書き足す内容"
        onChange={(e) => setContent(e.target.value)}
      />
      <div className="flex gap-2">
        <Button size="lg" className="font-dot" disabled={busy || unknown !== null || content.trim().length === 0} onClick={() => void submit()}>
          追加する
        </Button>
        <Button size="lg" variant="ghost" onClick={() => setOpen(false)}>
          閉じる
        </Button>
      </div>
      {error !== null && <ErrorNotice error={error} place="create" onAction={(a) => (a === "retry" ? void submit() : undefined)} />}
      {unknown && (
        <div className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3" role="alert">
          <p className="text-sm">作成できたか分かりませんでした。</p>
          {unknown.kind === "checking" && <p className="text-xs text-muted-foreground">確かめています…</p>}
          {unknown.kind === "found" && (
            <p className="text-sm text-muted-foreground">
              同じ内容の項目が見つかりました：{unknown.facts.map((f) => `「${f.content}」`).join("、")}
            </p>
          )}
          {unknown.kind !== "checking" && (
            <>
              <Button size="sm" variant="outline" className="self-start font-dot" onClick={() => void submit(true)}>
                作り直す
              </Button>
              <p className="text-xs text-muted-foreground">二重にできることがあります。</p>
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
