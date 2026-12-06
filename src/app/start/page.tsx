import { Suspense } from "react";
import { PersonaFormScreen } from "@/components/screens/persona-form-screen";

export default function StartPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <div className="space-y-2">
        <p className="font-dot text-sm tracking-widest text-muted-foreground">STEP 1</p>
        <h1 className="font-dot text-2xl">あなたのこと</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">物語の主人公は、あなた自身です。わかる範囲で教えてください。</p>
      </div>
      <Suspense fallback={null}>
        <PersonaFormScreen />
      </Suspense>
    </main>
  );
}
