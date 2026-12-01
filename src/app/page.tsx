import { Button } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-8 px-4 py-16">
      <div className="space-y-3">
        <p className="text-sm tracking-widest text-muted-foreground">WORLDLINE</p>
        <h1 className="text-4xl font-semibold tracking-tight">自分はひとり。人生は無限。</h1>
        <p className="text-muted-foreground">
          現実では経験できない出来事から、自分の別の人生を探索する。
        </p>
      </div>
      <div className="flex gap-3">
        <Button disabled>あなたの分身を作る（準備中）</Button>
      </div>
    </main>
  );
}
