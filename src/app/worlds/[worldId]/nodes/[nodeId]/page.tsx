import { Suspense } from "react";
import { TurnScreen } from "@/components/screens/turn-screen";

/** params は実行時に決まるので、Suspense の中で待つ */
async function TurnRoute({ params }: Pick<PageProps<"/worlds/[worldId]/nodes/[nodeId]">, "params">) {
  const { worldId, nodeId } = await params;
  return <TurnScreen key={`${worldId}/${nodeId}`} worldId={worldId} nodeId={nodeId} />;
}

export default function TurnPage(props: PageProps<"/worlds/[worldId]/nodes/[nodeId]">) {
  return (
    <main className="flex w-full flex-1 flex-col">
      <Suspense fallback={<p className="px-4 py-10 text-center text-muted-foreground">読み込んでいます…</p>}>
        <TurnRoute params={props.params} />
      </Suspense>
    </main>
  );
}
