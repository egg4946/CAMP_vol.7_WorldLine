import { Suspense } from "react";
import { WorldSetupScreen } from "@/components/screens/world-setup-screen";

export default function NewWorldPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <div className="space-y-2">
        <p className="font-dot text-sm tracking-widest text-muted-foreground">STEP 3</p>
        <h1 className="font-dot text-2xl">世界のルール</h1>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">読み込んでいます…</p>}>
        <WorldSetupScreen />
      </Suspense>
    </main>
  );
}
