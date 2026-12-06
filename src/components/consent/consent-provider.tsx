"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import type { EndpointId } from "@/contracts/endpoints";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { localStore } from "@/lib/browser-storage";
import { consentedCall, hasConsent, recordConsent } from "@/lib/consent";
import { CONSENT_TEXT, PRIVACY_NOTICE } from "@/lib/copy";

type ConsentContextValue = { ensureConsent(): Promise<boolean> };

const ConsentContext = createContext<ConsentContextValue | null>(null);

/** 同意のダイアログを出す部品。layout.tsx の <body> の中に置く */
export function ConsentProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pending = useRef<((agreed: boolean) => void)[]>([]);

  const settle = useCallback((agreed: boolean) => {
    if (agreed) recordConsent(localStore());
    const waiting = pending.current;
    pending.current = [];
    setOpen(false);
    for (const resolve of waiting) resolve(agreed);
  }, []);

  const ensureConsent = useCallback((): Promise<boolean> => {
    if (hasConsent(localStore())) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      pending.current.push(resolve);
      setOpen(true);
    });
  }, []);

  return (
    <ConsentContext.Provider value={{ ensureConsent }}>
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
            <DialogDescription>{CONSENT_TEXT}</DialogDescription>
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
