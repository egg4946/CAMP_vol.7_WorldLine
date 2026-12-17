import { Suspense } from "react";
import { TitleScreen } from "@/components/screens/title-screen";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-12 sm:py-16 lg:max-w-6xl lg:py-10">
      <div className="space-y-3">
        <p className="font-dot text-sm tracking-widest text-muted-foreground">WORLDLINE</p>
        <h1 className="font-dot text-3xl leading-snug sm:text-4xl">自分はひとり。人生は無限。</h1>
        <p className="leading-relaxed text-muted-foreground">現実では経験できない出来事から、自分の別の人生を探索する。</p>
      </div>
      <Suspense fallback={null}>
        <TitleScreen />
      </Suspense>
    </main>
  );
}
