"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConsent, useConsentedCall } from "@/components/consent/consent-provider";
import { ErrorNotice } from "@/components/error-notice";
import { Button } from "@/components/ui/button";
import type { RelationKind } from "@/lib/engine/schema";
import { ApiClientError } from "@/lib/api/client";
import { INTEREST_OPTIONS, OCCUPATION_OPTIONS, PEOPLE_NOTICE, PRIVACY_NOTICE, RELATION_LABELS, VALUE_OPTIONS } from "@/lib/copy";
import { isUnknownCreationResult } from "@/lib/errors/creation";
import type { ErrorAction } from "@/lib/errors/describe";
import {
  emptyPersonaForm,
  formFromPersona,
  toCreatePersonaBody,
  toUpdatePersonaBody,
  validatePersonaForm,
  type PersonaFormValues,
} from "@/lib/persona-form";
import { createPersona, getCurrentPersona, updatePersona, type Persona } from "@/lib/screen-api";
import { cn } from "@/lib/utils";
import { Chip, FieldError, fieldClass, MultiChoice, Panel, Section } from "./form-bits";

const MAX_PEOPLE = 8;

type Load =
  | { kind: "consent" }
  | { kind: "declined" }
  /** 送り先（getHealth）を確かめられず、同意を求められなかった。入力も送信もさせず、同意の確かめからやり直す */
  | { kind: "consent_failed"; error: unknown }
  | { kind: "loading" }
  | { kind: "ready"; original: Persona | null }
  | { kind: "failed"; error: unknown };

/** 作成の結果が分からないとき（設計書 8）。自動で再送しない */
type Unknown = { kind: "checking" } | { kind: "found"; persona: Persona } | { kind: "not_confirmed" };

function isAbort(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

/** あなたのこと（設計書 5.2）。人物像があれば修正モード */
export function PersonaFormScreen() {
  const router = useRouter();
  const { ensureConsent } = useConsent();
  const consentedCall = useConsentedCall();
  const [load, setLoad] = useState<Load>({ kind: "consent" });
  const [values, setValues] = useState<PersonaFormValues>(emptyPersonaForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unknown, setUnknown] = useState<Unknown | null>(null);

  const loadPersona = useCallback(async (signal?: AbortSignal) => {
    setLoad({ kind: "loading" });
    try {
      const persona = await getCurrentPersona(signal);
      setValues(formFromPersona(persona));
      setLoad({ kind: "ready", original: persona });
    } catch (error) {
      if (isAbort(error)) return;
      if (error instanceof ApiClientError && error.code === "NOT_FOUND") return setLoad({ kind: "ready", original: null });
      setLoad({ kind: "failed", error });
    }
  }, []);

  const start = useCallback(
    async (signal?: AbortSignal) => {
      // フォームを出す前に同意を求める（設計書 5.2 の1）
      setLoad({ kind: "consent" });
      let agreed: boolean;
      try {
        agreed = await ensureConsent();
      } catch (error) {
        // 送り先を確かめる通信の失敗・契約違反。「読み込んでいます…」のままにしない
        if (!signal?.aborted) setLoad({ kind: "consent_failed", error });
        return;
      }
      if (signal?.aborted) return;
      if (!agreed) return setLoad({ kind: "declined" });
      await loadPersona(signal);
    },
    [ensureConsent, loadPersona],
  );

  // 今の表示（離れると止まり、戻ると新しくなる。Next.js は離れた画面を隠して残すので、部品が外れたかでは分からない）
  const visit = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    visit.current = controller;
    void Promise.resolve().then(() => start(controller.signal));
    return () => controller.abort();
  }, [start]);

  const update = <K extends keyof PersonaFormValues>(key: K, value: PersonaFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(next)) if (k === key || k.startsWith(`${key}.`)) delete next[k];
      return next;
    });
  };

  const original = load.kind === "ready" ? load.original : null;

  const checkCreated = async () => {
    setUnknown({ kind: "checking" });
    try {
      setUnknown({ kind: "found", persona: await getCurrentPersona() });
    } catch {
      // NOT_FOUND でも未作成とは断定しない（Cookie を受け取れていなければ確かめようがない）
      setUnknown({ kind: "not_confirmed" });
    }
  };

  /** 結果不明のあいだは、警告つきの「作り直す」（recreate）からだけ送り直す（「次へ」や Enter では送らない） */
  const submit = async (recreate = false) => {
    if (unknown !== null && !recreate) return;
    setUnknown(null);
    setSendError(null);
    setNotice(null);
    const found = validatePersonaForm(values, original ? "update" : "create");
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSending(true);
    // 送った画面の表示。保存中に「タイトルへ戻る」などで離れていたら、遅れて返った応答で画面を移らない（保存はされている）
    const sentFrom = visit.current;
    const stillHere = () => sentFrom !== null && sentFrom === visit.current && !sentFrom.signal.aborted;
    try {
      if (original) {
        const body = toUpdatePersonaBody(original, values);
        if (body === null) return router.push("/me");
        const result = await consentedCall("updatePersona", () => updatePersona(original.id, body));
        if (result !== "declined" && stillHere()) router.push("/me");
      } else {
        const result = await consentedCall("createPersona", () => createPersona(toCreatePersonaBody(values)));
        if (result !== "declined" && stillHere()) router.push("/me");
      }
    } catch (error) {
      if (isAbort(error)) return;
      if (!original && isUnknownCreationResult(error)) {
        // 自動で再送しない。作れたかを確かめる
        setSendError(error);
        void checkCreated();
      } else if (original && error instanceof ApiClientError && error.code === "CONFLICT") {
        setNotice("登録内容が変わっていました。最新の内容を読み込みました");
        await loadPersona();
      } else {
        setSendError(error);
      }
    } finally {
      setSending(false);
    }
  };

  const onErrorAction = (action: ErrorAction) => {
    if (action === "retry") return void submit();
    if (action === "go_start") return void loadPersona();
    if (action === "reload_page") return window.location.reload();
    if (action === "check_created") return void checkCreated();
    if (action === "reload_persona") return void loadPersona();
  };

  if (load.kind === "consent" || load.kind === "loading") {
    return <p className="text-muted-foreground">読み込んでいます…</p>;
  }
  if (load.kind === "declined") {
    return (
      <Panel className="flex flex-col gap-3">
        <p className="leading-relaxed">同意していただかないと、あなたのことを入力できません。</p>
        <div className="flex flex-wrap gap-3">
          <Button size="lg" className="font-dot" onClick={() => void start()}>
            同意を確かめる
          </Button>
          <Link href="/" className="self-center text-sm text-muted-foreground underline underline-offset-4">
            タイトルへ戻る
          </Link>
        </div>
      </Panel>
    );
  }
  if (load.kind === "consent_failed") {
    // どの操作も、同意の確かめからやり直す（同意を確かめないまま入力欄を出さない）
    return <ErrorNotice error={load.error} place="persona" onAction={(a) => (a === "reload_page" ? window.location.reload() : void start())} />;
  }
  if (load.kind === "failed") {
    // 読み込みの失敗は、読み込みをやり直す（送信には回さない。original が無いまま作成を送らないように）
    return <ErrorNotice error={load.error} place="persona" onAction={(a) => (a === "reload_page" ? window.location.reload() : void loadPersona())} />;
  }

  const setPerson = (index: number, patch: Partial<PersonaFormValues["people"][number]>) =>
    update(
      "people",
      values.people.map((p, i) => (i === index ? { ...p, ...patch } : p)),
    );

  return (
    <form
      className="flex flex-col gap-8"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="rounded-md border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent">{PRIVACY_NOTICE}</p>
      {notice && <p className="text-sm text-primary">{notice}</p>}

      <Section title="職業">
        <div className="flex flex-wrap gap-2">
          {OCCUPATION_OPTIONS.map((o) => (
            <Chip key={o} selected={values.occupation === o} onClick={() => update("occupation", o)}>
              {o}
            </Chip>
          ))}
        </div>
        <input
          className={fieldClass}
          value={values.occupation}
          maxLength={50}
          placeholder="その他（自由に入力）"
          aria-label="職業"
          onChange={(e) => update("occupation", e.target.value)}
        />
        <FieldError message={errors.occupation} />
      </Section>

      <Section title="興味のあること" hint="1〜10個">
        <MultiChoice options={INTEREST_OPTIONS} value={values.interests} onChange={(v) => update("interests", v)} max={10} maxLength={30} addLabel="ほかの興味を追加" />
        <FieldError message={errors.interests} />
      </Section>

      <Section title="大事にしていること" hint="1〜5個">
        <MultiChoice options={VALUE_OPTIONS} value={values.values} onChange={(v) => update("values", v)} max={5} maxLength={30} addLabel="ほかに大事にしていることを追加" />
        <FieldError message={errors.values} />
      </Section>

      <Section title="身近な人（任意）" hint={`${PEOPLE_NOTICE}（最大${MAX_PEOPLE}人）`}>
        <ul className="flex flex-col gap-3">
          {values.people.map((person, i) => (
            <li key={person.id ?? `new-${i}`} className="flex flex-col gap-2 rounded-md border border-border bg-background/40 p-3">
              <div className="flex gap-2">
                <input
                  className={fieldClass}
                  value={person.nickname}
                  maxLength={20}
                  placeholder="呼び名（例：タク、友人A）"
                  aria-label={`${i + 1}人目の呼び名`}
                  onChange={(e) => setPerson(i, { nickname: e.target.value })}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="lg"
                  aria-label={`${i + 1}人目を消す`}
                  onClick={() =>
                    update(
                      "people",
                      values.people.filter((_, j) => j !== i),
                    )
                  }
                >
                  消す
                </Button>
              </div>
              <FieldError message={errors[`people.${i}.nickname`]} />
              <div className="flex flex-wrap gap-2">
                {(Object.keys(RELATION_LABELS) as RelationKind[]).map((r) => (
                  <Chip key={r} selected={person.relation === r} onClick={() => setPerson(i, { relation: r })}>
                    {RELATION_LABELS[r]}
                  </Chip>
                ))}
              </div>
              <input
                className={fieldClass}
                value={person.note}
                maxLength={100}
                placeholder="ひとこと（任意。例：お調子者）"
                aria-label={`${i + 1}人目のひとこと`}
                onChange={(e) => setPerson(i, { note: e.target.value })}
              />
              <FieldError message={errors[`people.${i}.note`]} />
            </li>
          ))}
        </ul>
        {values.people.length < MAX_PEOPLE && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="self-start font-dot"
            onClick={() => update("people", [...values.people, { nickname: "", relation: "friend", note: "" }])}
          >
            ＋ 追加
          </Button>
        )}
        <FieldError message={errors.people} />
      </Section>

      <div className="flex flex-col gap-4">
        <button
          type="button"
          aria-expanded={detailsOpen}
          className="self-start font-dot text-sm text-muted-foreground underline underline-offset-4"
          onClick={() => setDetailsOpen((o) => !o)}
        >
          {detailsOpen ? "▼" : "▶"} くわしく設定
        </button>
        {detailsOpen && (
          <div className="flex flex-col gap-6">
            <Section title="日常のひとこと" hint="500字まで">
              <textarea
                className={cn(fieldClass, "min-h-24 leading-relaxed")}
                value={values.dailyLife}
                maxLength={500}
                placeholder="例：授業とチーム開発の課題に追われている"
                onChange={(e) => update("dailyLife", e.target.value)}
              />
              <FieldError message={errors.dailyLife} />
            </Section>
            <Section title="物語の雰囲気">
              {(
                [
                  ["realism", "リアリティ"],
                  ["surprise", "意外性"],
                  ["conflict", "困難や葛藤"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center gap-3 text-sm">
                  <span className="w-24 shrink-0">{label}</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={values.storyPreference[key]}
                    className="flex-1 accent-[var(--primary)]"
                    onChange={(e) => update("storyPreference", { ...values.storyPreference, [key]: Number(e.target.value) })}
                  />
                  <span className="w-10 text-right font-dot text-primary">{values.storyPreference[key]}</span>
                </label>
              ))}
            </Section>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {Object.keys(errors).length > 0 && <p className="text-sm text-destructive">入力内容を確かめてください</p>}
        <Button type="submit" size="lg" className="h-11 self-end px-6 font-dot text-base" disabled={sending || unknown !== null}>
          {sending ? "送っています…" : "次へ"}
        </Button>
        {unknown ? (
          <UnknownCreation
            state={unknown}
            onContinue={() => router.push("/me")}
            onRecreate={() => void submit(true)}
          />
        ) : (
          sendError !== null && <ErrorNotice error={sendError} place={original ? "update_persona" : "create"} onAction={onErrorAction} />
        )}
      </div>
    </form>
  );
}

function UnknownCreation({ state, onContinue, onRecreate }: { state: Unknown; onContinue: () => void; onRecreate: () => void }) {
  return (
    <Panel className="flex flex-col gap-3 border-destructive/40" role="alert">
      <p className="leading-relaxed">作成できたか分かりませんでした。</p>
      {state.kind === "checking" && <p className="text-sm text-muted-foreground">作成できたかを確かめています…</p>}
      {state.kind === "found" && (
        <>
          <p className="text-sm text-muted-foreground">
            あなたのこと（{state.persona.occupation}・{state.persona.interests.slice(0, 3).join("・")}）が見つかりました。
          </p>
          <Button size="lg" className="self-start font-dot" onClick={onContinue}>
            この内容で続ける
          </Button>
        </>
      )}
      {state.kind !== "checking" && (
        <div className="flex flex-col gap-1">
          <Button variant="outline" size="lg" className="self-start font-dot" onClick={onRecreate}>
            作り直す
          </Button>
          <p className="text-xs text-muted-foreground">二重にできることがあります。入力した内容はそのまま残っています。</p>
        </div>
      )}
    </Panel>
  );
}
