"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useEffect, useState, type ReactNode } from "react";

/** tourId：ターン画面のツアーが指す目印（data-tour の値） */
export type DockTab = { id: string; label: string; content: ReactNode; tourId?: string };

/** スマホ：下に固定したボタンと、下から出る欄（シート） */
export function MobileDock({ tabs }: { tabs: DockTab[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = tabs.find((t) => t.id === openId) ?? null;
  // 分岐の木から別のターンへ移ると、Next.js はこのページを隠して状態を残す。戻ったときにシートが開いたままにならないよう、離れるときに閉じる
  useEffect(() => () => setOpenId(null), []);

  return (
    <>
      <nav className="fixed inset-x-0 bottom-0 z-30 grid border-t border-border bg-background/95 backdrop-blur md:hidden" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map((t) => (
          <button key={t.id} type="button" data-tour={t.tourId} className="min-h-12 font-dot text-sm text-foreground active:bg-muted" onClick={() => setOpenId(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      <DialogPrimitive.Root open={open !== null} onOpenChange={(next) => !next && setOpenId(null)}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Backdrop className="fixed inset-0 z-40 bg-black/50 md:hidden" />
          <DialogPrimitive.Popup className="fixed inset-x-0 bottom-0 z-50 flex max-h-[80vh] flex-col gap-4 overflow-y-auto rounded-t-xl border-t border-border bg-card p-4 pb-8 outline-none md:hidden">
            <div className="flex items-center justify-between">
              <DialogPrimitive.Title className="font-dot text-base">{open?.label}</DialogPrimitive.Title>
              <DialogPrimitive.Close className="min-h-11 px-3 text-sm text-muted-foreground">閉じる</DialogPrimitive.Close>
            </div>
            {open?.content}
          </DialogPrimitive.Popup>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </>
  );
}
