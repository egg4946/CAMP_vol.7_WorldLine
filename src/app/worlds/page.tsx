import { Suspense } from "react";
import { WorldListScreen } from "@/components/screens/world-list-screen";

export default function WorldsPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10">
      <h1 className="font-dot text-2xl">あなたの世界線</h1>
      <Suspense fallback={null}>
        <WorldListScreen />
      </Suspense>
    </main>
  );
}
