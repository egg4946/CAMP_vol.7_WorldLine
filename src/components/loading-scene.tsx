import { WalkingHero } from "@/components/pixel/walking-hero";

/** AIを待つ間の画面：歩く主人公と段階の文言（設計書 8） */
export function LoadingScene({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center gap-5 py-12" role="status" aria-live="polite">
      <div className="relative flex h-28 w-full max-w-sm items-end justify-center overflow-hidden rounded-lg border border-border bg-gradient-to-b from-[#1a2350] to-card">
        <div className="absolute inset-x-0 bottom-3 h-px bg-border" />
        <div className="relative mb-3">
          <WalkingHero scale={3} />
        </div>
      </div>
      <p className="font-dot text-base text-primary">{message}</p>
    </div>
  );
}
