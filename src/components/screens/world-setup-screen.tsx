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
import { PRIVACY_NOTICE, RULES_EDIT_LABEL, RULES_LOCK_HINT } from "@/lib/copy";
import { isUnknownCreationResult, worldCandidates } from "@/lib/errors/creation";
import { createLatestRequest } from "@/lib/latest-request";
import { PREMISE_KEY } from "@/lib/persona-form";
import { apiModeOf, createWorld, createWorldSetup, getCurrentPersona, listWorlds, type Persona, type WorldSummary } from "@/lib/screen-api";
import {
  draftFromProposal,
  hasRuleErrors,
  isSentDraft,
  keepsDraftOnPickAgain,
  keepsUnknownDraft,
  markCreateSent,
  matchesDraft,
  SETUP_DRAFT_KEY,
  SetupDraftSchema,
  toCreateWorldBody,
  validateDraft,
  type DraftOwner,
  type SetupDraft,
} from "@/lib/setup-draft";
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
  | { kind: "editing" }
  /** 作成できて、ターン画面へ移るところ（移り終わるまで待ちの絵を出したままにする） */
  | { kind: "opening" };

/** readFailed：一覧そのものが読めなかった（候補が無いとは言えない） */
type Unknown = { kind: "checking" } | { kind: "listed"; candidates: WorldSummary[]; readFailed: boolean };

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

/** 世界線を作る先（本物のAPIか固定データか）。準備中なら null */
function currentSource(): DraftOwner["source"] | null {
  const mode = apiModeOf("createWorld");
  return mode === "unavailable" ? null : mode;
}

/** 今の「もしも」・人物像・作成元と一致する下書きだけを読む（固定データの下書きを本物のAPIに送らない） */
function readDraft(premise: string, personaId: string): SetupDraft | null {
  const draft = readJson(sessionStore(), SETUP_DRAFT_KEY, SetupDraftSchema);
  const source = currentSource();
  return draft && source && matchesDraft(draft, { premise, personaId, source }) ? draft : null;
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
  const [draft, setDraft] = useState<SetupDraft | null>(null);
  const [persona, setPersona] = useState<Persona | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "persona" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  // ルールは最初は読むだけで出し、「手直しする」かルールの誤りのときだけ入力欄にする（設計書 2026-12-09 5.5）
  const [editingRules, setEditingRules] = useState(false);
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
        const source = currentSource();
        if (source === null) return;
        const next = draftFromProposal(chosen, result, { personaId: p.id, source });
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

  const checkCreated = useCallback(async () => {
    setUnknown({ kind: "checking" });
    try {
      const { worlds } = await listWorlds();
      setUnknown({ kind: "listed", candidates: worldCandidates(worlds, sentAt.current ?? new Date()), readFailed: false });
    } catch {
      setUnknown({ kind: "listed", candidates: [], readFailed: true });
    }
  }, []);

  /** 人物像を読み、下書きがあれば（同意を確かめて）編集へ、無ければ提案を作る */
  const load = useCallback(
    async (signal: AbortSignal) => {
      // Next.js は離れたページを隠して状態を残す（Activity）。戻ってきたら「もしも」と下書きを sessionStorage から読み直し、
      // 前の作成の結果やエラーを消す（作成済みの古い下書きから、もう一度作れてしまわないように）
      const chosen = sessionStore().get(PREMISE_KEY);
      setPremise(chosen);
      setDraft(null);
      setPhase({ kind: "persona" });
      setErrors({});
      setEditingRules(false);
      setCreateError(null);
      setUnknown(null);
      try {
        const p = await getCurrentPersona(signal);
        if (signal.aborted) return;
        setPersona(p);
        const current = sessionStore().get(PREMISE_KEY);
        if (current === null) return setPhase({ kind: "pick" });
        const saved = readDraft(current, p.id);
        if (saved) {
          setDraft(saved);
          // 前の作成の結果が分からないまま再読み込みした：結果不明のまま続ける（通常の送信は止め、一覧を確かめる）
          if (saved.createSentAt) {
            sentAt.current = new Date(saved.createSentAt);
            void checkCreated();
          }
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
    [checkCreated, ensureConsent, propose],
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
    // 作成の結果が分からないままの下書きと同じ「もしも」を選び直した：下書きを消さず、結果不明の確かめに戻る（二重に作らない）
    const source = currentSource();
    const stored = readJson(sessionStore(), SETUP_DRAFT_KEY, SetupDraftSchema);
    if (persona && source !== null && keepsUnknownDraft(stored, chosen, { personaId: persona.id, source })) {
      void load(life.current?.signal ?? new AbortController().signal);
      return;
    }
    sessionStore().remove(SETUP_DRAFT_KEY);
    setPremise(chosen);
    setDraft(null);
    setUnknown(null);
    setCreateError(null);
    setEditingRules(false);
    if (persona) void propose(persona, chosen);
  };

  const pickAgain = () => {
    sessionStore().remove(PREMISE_KEY);
    // 作成の結果が不明な下書きは残す（同じもしもを選び直したら、choosePremise が結果の確かめに戻す。別のもしもなら、そこで消す）
    if (!keepsDraftOnPickAgain(readJson(sessionStore(), SETUP_DRAFT_KEY, SetupDraftSchema))) sessionStore().remove(SETUP_DRAFT_KEY);
    setPremise(null);
    setDraft(null);
    setPhase({ kind: "pick" });
  };

  /** recreate：結果不明のあとの「作り直す」だけが true（通常の送信は、結果不明のあいだ止める） */
  const start = async (recreate = false) => {
    if (!draft || !persona) return;
    if ((unknown !== null || draft.createSentAt !== undefined) && !recreate) return;
    const source = currentSource();
    if (source === null || !matchesDraft(draft, { premise: draft.premise, personaId: persona.id, source })) {
      // 作成元（本物か固定データか）が変わった：この下書きは送らず、読み直す
      void load(life.current?.signal ?? new AbortController().signal);
      return;
    }
    const found = validateDraft(draft);
    setErrors(found);
    // ルールの誤りのときだけ手直しの欄を開く（タイトルや答えの誤りは、その欄に出る）
    if (hasRuleErrors(found)) setEditingRules(true);
    if (Object.keys(found).length > 0) return;
    setCreateError(null);
    setCreating(true);
    // この送信の前から結果不明だったか（作り直し）。そのときは、この送信が作られなかったと分かっても印を外さない
    const before = draft.createSentAt;
    // 送った画面の表示（離れると life が止まり、戻ると新しくなる）と、送った下書き。遅れて返った応答は、これがまだ有効なときだけ反映する
    const visit = life.current;
    const sent: { draft: SetupDraft | null } = { draft: null };
    const sentIsStored = () => sent.draft !== null && isSentDraft(readJson(sessionStore(), SETUP_DRAFT_KEY, SetupDraftSchema), sent.draft);
    try {
      const result = await consentedCall("createWorld", () => {
        // 同意のダイアログを開いたまま画面を離れていたら、送らない（離れた画面から世界線を作らない）
        if (visit !== life.current || visit?.signal.aborted) throw new DOMException("画面を離れたので送りません", "AbortError");
        // 同意のあと、送る直前に結果不明の印を下書きに残す（応答の前に再読み込みしても、通常の送信からは送らない）。
        // 結果不明の表示を消すのもここ（同意を断ったら、復旧の表示はそのまま残す）
        const marked = markCreateSent(draft, new Date());
        sent.draft = marked;
        change(marked);
        sentAt.current = new Date(marked.createSentAt ?? Date.now());
        setUnknown(null);
        return createWorld(toCreateWorldBody(persona.id, draft));
      });
      if (result === "declined") return;
      // 作成済みの下書きを残さない（戻ったときに同じ世界線をもう一度作れないように）。
      // ただし、離れたあとに選び始めた別の下書きと「もしも」は消さない
      if (sentIsStored() && sent.draft) {
        sessionStore().remove(SETUP_DRAFT_KEY);
        if (sessionStore().get(PREMISE_KEY) === sent.draft.premise) sessionStore().remove(PREMISE_KEY);
      }
      // 送った画面をもう離れた（戻って別の操作を始めたかもしれない）：画面を移らない。世界線は一覧から開ける
      if (visit !== life.current || visit?.signal.aborted) return;
      setDraft(null);
      setPhase({ kind: "opening" });
      router.push(`/worlds/${result.id}/nodes/${result.rootNodeId}`);
    } catch (error) {
      // 送ったあとに画面を離れた：作れたか分からないので、印は残す
      if (isAbort(error)) return;
      // 結果不明：自動で再送しない・自動で開かない（設計書 8）。印は送る前に残してある
      if (isUnknownCreationResult(error)) void checkCreated();
      else {
        setCreateError(error);
        if (before !== undefined) {
          // 前の送信の結果はまだ分からない：「作り直す」を出したままにする
          void checkCreated();
        } else if (sentIsStored()) {
          // 作られていないと分かった：送る前の下書き（印なし）に戻す（離れたあとの別の下書きは上書きしない）
          change(draft);
        }
      }
    } finally {
      setCreating(false);
    }
  };

  if (phase.kind === "persona") return <p className="text-muted-foreground">読み込んでいます…</p>;
  if (phase.kind === "opening") return <LoadingScene message="物語をひらいています…" />;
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

      <Section title="世界のルール" hint={editingRules ? RULES_LOCK_HINT : undefined}>
        {!editingRules ? (
          <>
            <ol className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
              {draft.rules.map((rule, i) => (
                <li key={i} className="flex items-start gap-2 leading-relaxed">
                  <span className="shrink-0 font-dot text-sm text-accent">{i + 1}</span>
                  {/* 空白の無い長い文字列（英字など）も枠の中で折り返す */}
                  <span className="min-w-0 flex-1 wrap-anywhere">{rule}</span>
                </li>
              ))}
            </ol>
            <Button variant="outline" size="lg" className="self-start font-dot" onClick={() => setEditingRules(true)}>
              {RULES_EDIT_LABEL}
            </Button>
          </>
        ) : (
          <>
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
          </>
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
        <Button size="lg" className="h-11 self-end px-6 font-dot text-base" disabled={unknown !== null || draft.createSentAt !== undefined} onClick={() => void start()}>
          この世界で始める
        </Button>
        {createError !== null && (
          <ErrorNotice
            error={createError}
            place="create"
            // 結果不明のあいだは、送り直しを警告つきの「作り直す」だけにする（「もう一度」は出さない）
            hideAction={draft.createSentAt !== undefined}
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
