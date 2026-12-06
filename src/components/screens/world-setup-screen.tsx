"use client";

import { useRouter } from "next/navigation";
import { use, useCallback, useEffect, useRef, useState } from "react";
import { browser } from "react-dom";
import { useConsent, useConsentedCall } from "@/components/consent/consent-provider";
import { ErrorNotice } from "@/components/error-notice";
import { LoadingScene } from "@/components/loading-scene";
import { Button } from "@/components/ui/button";
import { ApiClientError } from "@/lib/api/client";
import { readJson, sessionStore, writeJson } from "@/lib/browser-storage";
import { PRIVACY_NOTICE } from "@/lib/copy";
import { isUnknownCreationResult, worldCandidates } from "@/lib/errors/creation";
import { createLatestRequest } from "@/lib/latest-request";
import { PREMISE_KEY } from "@/lib/persona-form";
import { createWorld, createWorldSetup, getCurrentPersona, listWorlds, type Persona, type WorldSummary } from "@/lib/screen-api";
import { draftFromProposal, SETUP_DRAFT_KEY, SetupDraftSchema, toCreateWorldBody, validateDraft, type SetupDraft } from "@/lib/setup-draft";
import { cn } from "@/lib/utils";
import { Chip, FieldError, fieldClass, Panel, Section } from "./form-bits";
import { PremisePicker } from "./premise-picker";

const MAX_RULES = 10;

type Phase =
  | { kind: "persona" }
  | { kind: "pick" }
  | { kind: "proposing" }
  | { kind: "declined" }
  /** 下書きはあるが、同意の記録が無い（欄は開かない。下書きは残す） */
  | { kind: "consent_needed" }
  /** step：やり直す処理（人物像の読み込みか、提案か） */
  | { kind: "failed"; error: unknown; place: "persona" | "other"; step: "load" | "propose" }
  | { kind: "editing" };

/** readFailed：一覧そのものが読めなかった（候補が無いとは言えない） */
type Unknown = { kind: "checking" } | { kind: "listed"; candidates: WorldSummary[]; readFailed: boolean };

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

function readDraft(premise: string | null): SetupDraft | null {
  const draft = readJson(sessionStore(), SETUP_DRAFT_KEY, SetupDraftSchema);
  return draft && draft.premise === premise ? draft : null;
}

/** 世界のルールと質問（設計書 5.4）。提案と編集中の内容は sessionStorage に置き、再読み込みでAIを呼び直さない */
export function WorldSetupScreen() {
  use(browser("選んだ「もしも」と下書きは sessionStorage にある"));
  const router = useRouter();
  const consentedCall = useConsentedCall();
  const { ensureConsent } = useConsent();
  // 提案（AI）は最新の1件だけを生かす。画面を離れるか作り直すと前のものを止め、遅れて返った結果は反映しない
  const [latest] = useState(createLatestRequest);
  const life = useRef<AbortController | null>(null);
  const [premise, setPremise] = useState<string | null>(() => sessionStore().get(PREMISE_KEY));
  const [draft, setDraft] = useState<SetupDraft | null>(() => readDraft(sessionStore().get(PREMISE_KEY)));
  const [persona, setPersona] = useState<Persona | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "persona" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<unknown>(null);
  const [unknown, setUnknown] = useState<Unknown | null>(null);
  const sentAt = useRef<Date | null>(null);

  const propose = useCallback(
    async (p: Persona, chosen: string) => {
      const signal = latest.start();
      setPhase({ kind: "proposing" });
      try {
        const result = await consentedCall("createWorldSetup", () => createWorldSetup({ personaId: p.id, premise: chosen }, signal));
        if (signal.aborted) return;
        if (result === "declined") return setPhase({ kind: "declined" });
        const next = draftFromProposal(chosen, result);
        writeJson(sessionStore(), SETUP_DRAFT_KEY, next);
        setDraft(next);
        setPhase({ kind: "editing" });
      } catch (error) {
        if (signal.aborted || isAbort(error)) return;
        const place = error instanceof ApiClientError && error.code === "NOT_FOUND" ? "persona" : "other";
        setPhase({ kind: "failed", error, place, step: "propose" });
      }
    },
    [consentedCall, latest],
  );

  /** 人物像を読み、下書きがあれば（同意を確かめて）編集へ、無ければ提案を作る */
  const load = useCallback(
    async (signal: AbortSignal) => {
      // Next.js は離れたページを隠して状態を残す（Activity）。戻ってきたら「もしも」と下書きを sessionStorage から読み直し、
      // 前の作成の結果やエラーを消す（作成済みの古い下書きから、もう一度作れてしまわないように）
      const chosen = sessionStore().get(PREMISE_KEY);
      setPremise(chosen);
      setDraft(readDraft(chosen));
      setPhase({ kind: "persona" });
      setErrors({});
      setCreateError(null);
      setUnknown(null);
      try {
        const p = await getCurrentPersona(signal);
        if (signal.aborted) return;
        setPersona(p);
        const current = sessionStore().get(PREMISE_KEY);
        if (current === null) return setPhase({ kind: "pick" });
        if (readDraft(current)) {
          // 下書きの欄も、開く前に同意を求める（設計書 5.0）。断られたら下書きは残し、欄は開かない
          const agreed = await ensureConsent();
          if (signal.aborted) return;
          return setPhase(agreed ? { kind: "editing" } : { kind: "consent_needed" });
        }
        return propose(p, current);
      } catch (error) {
        if (!signal.aborted && !isAbort(error)) setPhase({ kind: "failed", error, place: "persona", step: "load" });
      }
    },
    [ensureConsent, propose],
  );

  useEffect(() => {
    const controller = new AbortController();
    life.current = controller;
    void Promise.resolve().then(() => load(controller.signal));
    return () => {
      controller.abort();
      latest.abort();
    };
  }, [load, latest]);

  const change = (next: SetupDraft) => {
    setDraft(next);
    writeJson(sessionStore(), SETUP_DRAFT_KEY, next);
  };

  const choosePremise = (chosen: string) => {
    sessionStore().set(PREMISE_KEY, chosen);
    sessionStore().remove(SETUP_DRAFT_KEY);
    setPremise(chosen);
    setDraft(null);
    setUnknown(null);
    setCreateError(null);
    if (persona) void propose(persona, chosen);
  };

  const pickAgain = () => {
    sessionStore().remove(PREMISE_KEY);
    sessionStore().remove(SETUP_DRAFT_KEY);
    setPremise(null);
    setDraft(null);
    setPhase({ kind: "pick" });
  };

  const checkCreated = async () => {
    setUnknown({ kind: "checking" });
    try {
      const { worlds } = await listWorlds();
      setUnknown({ kind: "listed", candidates: worldCandidates(worlds, sentAt.current ?? new Date()), readFailed: false });
    } catch {
      setUnknown({ kind: "listed", candidates: [], readFailed: true });
    }
  };

  /** recreate：結果不明のあとの「作り直す」だけが true（通常の送信は、結果不明のあいだ止める） */
  const start = async (recreate = false) => {
    if (!draft || !persona) return;
    if (unknown !== null && !recreate) return;
    const found = validateDraft(draft);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setCreateError(null);
    setUnknown(null);
    setCreating(true);
    try {
      const result = await consentedCall("createWorld", () => {
        sentAt.current = new Date();
        return createWorld(toCreateWorldBody(persona.id, draft));
      });
      if (result === "declined") return;
      sessionStore().remove(SETUP_DRAFT_KEY);
      sessionStore().remove(PREMISE_KEY);
      // 作成済みの下書きを画面に残さない（戻ったときに同じ世界線をもう一度作れないように）
      setDraft(null);
      setPhase({ kind: "persona" });
      router.push(`/worlds/${result.id}/nodes/${result.rootNodeId}`);
    } catch (error) {
      if (isAbort(error)) return;
      // 結果不明：自動で再送しない・自動で開かない（設計書 8）
      if (isUnknownCreationResult(error)) void checkCreated();
      else setCreateError(error);
    } finally {
      setCreating(false);
    }
  };

  if (phase.kind === "persona") return <p className="text-muted-foreground">読み込んでいます…</p>;
  if (phase.kind === "failed") {
    return (
      <ErrorNotice
        error={phase.error}
        place={phase.place}
        onAction={(a) => {
          if (a === "go_start") router.push("/start");
          else if (a === "reload_page") window.location.reload();
          else if (a === "retry" && phase.step === "load") void load(life.current?.signal ?? new AbortController().signal);
          else if (a === "retry" && persona && premise) void propose(persona, premise);
        }}
      />
    );
  }
  if (phase.kind === "pick" || premise === null) return <PremisePicker title="もしも、○○だったら？" onChoose={choosePremise} />;
  if (phase.kind === "proposing") return <LoadingScene message="世界のルールを考えています…" />;
  if (phase.kind === "declined") {
    return (
      <Panel className="flex flex-col gap-3">
        <p className="text-sm leading-relaxed">同意していただければ、AIがこの世界のルールを提案します。</p>
        <Button size="lg" className="self-start font-dot" onClick={() => persona && void propose(persona, premise)}>
          提案を作る
        </Button>
      </Panel>
    );
  }
  if (phase.kind === "consent_needed") {
    return (
      <Panel className="flex flex-col gap-3">
        <p className="text-sm leading-relaxed">同意していただければ、下書きの続きを編集できます。下書きはそのまま残っています。</p>
        <Button
          size="lg"
          className="self-start font-dot"
          onClick={() => void ensureConsent().then((agreed) => agreed && setPhase({ kind: "editing" }))}
        >
          同意して続ける
        </Button>
      </Panel>
    );
  }
  if (!draft) return null;
  if (creating) return <LoadingScene message="世界線をつくっています…" />;

  const setRule = (i: number, value: string) => change({ ...draft, rules: draft.rules.map((r, j) => (j === i ? value : r)) });

  return (
    <div className="flex flex-col gap-8">
      <Panel className="flex flex-col gap-2">
        <p className="font-dot text-xs text-muted-foreground">もしも…</p>
        <p className="leading-relaxed">{premise}</p>
        <button type="button" className="self-start text-sm text-muted-foreground underline underline-offset-4" onClick={pickAgain}>
          もしもを選び直す
        </button>
      </Panel>

      <p className="text-xs text-accent">{PRIVACY_NOTICE}</p>

      <Section title="タイトル">
        <input className={fieldClass} value={draft.title} maxLength={50} aria-label="タイトル" onChange={(e) => change({ ...draft, title: e.target.value })} />
        <FieldError message={errors.title} />
      </Section>

      <Section title="世界のルール" hint="ルールは作成後に変更できません">
        <ol className="flex flex-col gap-2">
          {draft.rules.map((rule, i) => (
            <li key={i} className="flex flex-col gap-1">
              <div className="flex items-start gap-2">
                <span className="mt-2 font-dot text-sm text-accent">{i + 1}</span>
                <textarea
                  className={cn(fieldClass, "min-h-16 leading-relaxed")}
                  value={rule}
                  maxLength={200}
                  aria-label={`ルール${i + 1}`}
                  onChange={(e) => setRule(i, e.target.value)}
                />
                <Button variant="ghost" size="lg" aria-label={`ルール${i + 1}を消す`} onClick={() => change({ ...draft, rules: draft.rules.filter((_, j) => j !== i) })}>
                  消す
                </Button>
              </div>
              <FieldError message={errors[`rules.${i}`]} />
            </li>
          ))}
        </ol>
        {draft.rules.length < MAX_RULES && (
          <Button variant="outline" size="lg" className="self-start font-dot" onClick={() => change({ ...draft, rules: [...draft.rules, ""] })}>
            ＋ ルールを追加
          </Button>
        )}
        <FieldError message={errors.rules} />
      </Section>

      {draft.proposal.questions.length > 0 && (
        <Section title="あなたに聞きたいこと" hint="答えなくても進めます">
          {draft.proposal.questions.map((q) => {
            const answer = draft.answers[q.id] ?? "";
            const setAnswer = (value: string) => change({ ...draft, answers: { ...draft.answers, [q.id]: value } });
            return (
              <div key={q.id} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
                <p className="leading-relaxed">{q.text}</p>
                <div className="flex flex-wrap gap-2">
                  {q.options.map((o) => (
                    <Chip key={o} selected={answer === o} onClick={() => setAnswer(answer === o ? "" : o)}>
                      {o}
                    </Chip>
                  ))}
                </div>
                {q.allowFreeText && (
                  <input
                    className={fieldClass}
                    value={q.options.includes(answer) ? "" : answer}
                    maxLength={200}
                    placeholder="自分の言葉で答える"
                    aria-label={`${q.text}（自由に答える）`}
                    onChange={(e) => setAnswer(e.target.value)}
                  />
                )}
                <FieldError message={errors[`answers.${q.id}`]} />
              </div>
            );
          })}
        </Section>
      )}

      <div className="flex flex-col gap-3 border-t border-border pt-6">
        {Object.keys(errors).length > 0 && <p className="text-sm text-destructive">入力内容を確かめてください</p>}
        <Button size="lg" className="h-11 self-end px-6 font-dot text-base" disabled={unknown !== null} onClick={() => void start()}>
          この世界で始める
        </Button>
        {createError !== null && (
          <ErrorNotice
            error={createError}
            place="create"
            onAction={(a) => {
              if (a === "retry") void start();
              else if (a === "go_start") router.push("/start");
            }}
          />
        )}
        {unknown && (
          <Panel className="flex flex-col gap-3 border-destructive/40" role="alert">
            <p>作成できたか分かりませんでした。</p>
            {unknown.kind === "checking" ? (
              <p className="text-sm text-muted-foreground">世界線の一覧を確かめています…</p>
            ) : (
              <>
                {unknown.candidates.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    <p className="text-sm text-muted-foreground">作成できているかもしれない世界線：</p>
                    <ul className="flex flex-col gap-2">
                      {unknown.candidates.map((w) => (
                        <li key={w.id} className="flex items-center gap-3 rounded-md border border-border p-2">
                          <span className="min-w-0 flex-1 truncate">{w.title}</span>
                          <span className="text-xs text-muted-foreground">{new Date(w.createdAt).toLocaleTimeString("ja-JP")}</span>
                          <Button size="sm" className="font-dot" onClick={() => router.push(`/worlds/${w.id}/nodes/${w.latestNodeId}`)}>
                            開く
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : unknown.readFailed ? (
                  <p className="text-sm text-muted-foreground">世界線の一覧を読めませんでした。少し待ってから読み直してください。</p>
                ) : (
                  <p className="text-sm text-muted-foreground">まだ一覧に出ていません。少し待ってから読み直してください。</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" className="font-dot" onClick={() => void checkCreated()}>
                    少し待ってから一覧を読み直す
                  </Button>
                  <Button size="sm" variant="outline" className="font-dot" onClick={() => void start(true)}>
                    作り直す
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">「作り直す」と、二重にできることがあります。入力した内容はそのまま残っています。</p>
              </>
            )}
          </Panel>
        )}
      </div>
    </div>
  );
}
