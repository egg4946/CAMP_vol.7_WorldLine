import { Suspense } from "react";
import { BackLink } from "@/components/guide/back-link";
import { GuideNote } from "@/components/guide/guide-note";
import { StepProgress } from "@/components/guide/step-progress";
import { PersonaFormScreen } from "@/components/screens/persona-form-screen";
import { STEP_GUIDES } from "@/lib/copy";

export default function StartPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <div className="space-y-3">
        <BackLink step="profile" />
        <StepProgress current="profile" showPremise />
        <h1 className="font-dot text-2xl">あなたのこと</h1>
        <GuideNote>{STEP_GUIDES.profile}</GuideNote>
      </div>
      <Suspense fallback={null}>
        <PersonaFormScreen />
      </Suspense>
    </main>
  );
}
