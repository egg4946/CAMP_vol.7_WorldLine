import { Suspense } from "react";
import { BackLink } from "@/components/guide/back-link";
import { GuideNote } from "@/components/guide/guide-note";
import { StepProgress } from "@/components/guide/step-progress";
import { WorldSetupScreen } from "@/components/screens/world-setup-screen";
import { STEP_GUIDES } from "@/lib/copy";

export default function NewWorldPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <div className="space-y-3">
        <BackLink step="rules" />
        <StepProgress current="rules" showPremise={false} />
        <h1 className="font-dot text-2xl">世界のルール</h1>
        <GuideNote>{STEP_GUIDES.rules}</GuideNote>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">読み込んでいます…</p>}>
        <WorldSetupScreen />
      </Suspense>
    </main>
  );
}
