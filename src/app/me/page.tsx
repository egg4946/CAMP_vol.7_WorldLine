import { Suspense } from "react";
import { BackLink } from "@/components/guide/back-link";
import { GuideNote } from "@/components/guide/guide-note";
import { StepProgress } from "@/components/guide/step-progress";
import { MeScreen } from "@/components/screens/me-screen";
import { STEP_GUIDES } from "@/lib/copy";

export default function MePage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <div className="space-y-3">
        <BackLink step="understanding" />
        <StepProgress current="understanding" showPremise />
        <h1 className="font-dot text-2xl">AIが理解したあなた</h1>
        <GuideNote>{STEP_GUIDES.understanding}</GuideNote>
      </div>
      <Suspense fallback={null}>
        <MeScreen />
      </Suspense>
    </main>
  );
}
