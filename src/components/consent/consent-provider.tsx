"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import type { EndpointId } from "@/contracts/endpoints";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { localStore } from "@/lib/browser-storage";
import { endpoints } from "@/contracts/endpoints";
import { callApi } from "@/lib/api/client";
import { consentedCall, createConsentGate } from "@/lib/consent";
import { PRIVACY_NOTICE } from "@/lib/copy";

type ConsentContextValue = {
  ensureConsent(): Promise<boolean>;
  /** 今の送り先の版に同意済みか（ダイアログは出さない。自動の送り直しの前に読み直す） */
  hasCurrentConsent(): boolean;
};

const ConsentContext = createContext<ConsentContextValue | null>(null);

/**
 * 同意のダイアログを出す部品。layout.tsx の <body> の中に置く。
 * 送り先と文言は、送る直前に毎回サーバー（getHealth）に聞いて決める（createConsentGate）。
 * 画面は事前レンダリングされるので、layout でサーバーの AI_PROVIDER を読んで渡すと、ビルドした時点の送り先で固まってしまう
 */
export function ConsentProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  // 同意を待っている呼び出し（ダイアログを閉じたら全員に答える）。描画には使わない
  const [{ gate, pending }] = useState(() => {
    const waiting: ((agreed: boolean) => void)[] = [];
    return {
      pending: waiting,
      gate: createConsentGate({
        store: localStore(),
        fetchProvider: async () => (await callApi(endpoints.getHealth)).aiProvider,
        ask: (nextText) =>
          new Promise<boolean>((resolve) => {
            waiting.push(resolve);
            setText(nextText);
            setOpen(true);
          }),
      }),
    };
  });

  const settle = useCallback(
    (agreed: boolean) => {
      const waiting = pending.splice(0);
      setOpen(false);
      for (const resolve of waiting) resolve(agreed);
    },
    [pending],
  );

  const ensureConsent = useCallback(() => gate.ensure(), [gate]);
  const hasCurrentConsent = useCallback(() => gate.hasCurrent(), [gate]);

  return (
    <ConsentContext.Provider value={{ ensureConsent, hasCurrentConsent }}>
      {children}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          // 外側を押す・Esc で閉じたら「やめる」と同じ
          if (!next) settle(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>はじめる前に</DialogTitle>
            <DialogDescription>{text}</DialogDescription>
            <p className="text-sm text-accent">{PRIVACY_NOTICE}</p>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="lg" onClick={() => settle(false)}>
              やめる
            </Button>
            <Button size="lg" onClick={() => settle(true)}>
              同意してはじめる
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </ConsentContext.Provider>
  );
}

export function useConsent(): ConsentContextValue {
  const value = useContext(ConsentContext);
  if (!value) throw new Error("ConsentProvider の中で使ってください");
  return value;
}

/** 同意が要るAPIを、呼ぶたびに同意を確かめてから呼ぶ（送り直しも含む） */
export function useConsentedCall() {
  const { ensureConsent } = useConsent();
  return useCallback(
    <T,>(endpointId: EndpointId, call: () => T | Promise<T>): Promise<T | "declined"> => consentedCall(endpointId, ensureConsent, call),
    [ensureConsent],
  );
}
