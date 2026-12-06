import { Suspense } from "react";
import { MeScreen } from "@/components/screens/me-screen";

export default function MePage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <div className="space-y-2">
        <p className="font-dot text-sm tracking-widest text-muted-foreground">STEP 2</p>
        <h1 className="font-dot text-2xl">AIが理解したあなた</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">合っているものは「合ってる」、違うものは「違う」と教えてください。全部に答えなくても進めます。</p>
      </div>
      <Suspense fallback={null}>
        <MeScreen />
      </Suspense>
    </main>
  );
}
