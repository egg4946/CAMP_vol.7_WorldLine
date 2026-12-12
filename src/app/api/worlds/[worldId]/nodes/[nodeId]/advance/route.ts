import { endpoints } from "@/contracts/endpoints";
import { getWorldLineAi } from "@/server/ai/provider";
import { advanceWorldNode } from "@/server/advance";
import { streamRoute } from "@/server/http/route";
import { currentPlayerId } from "@/server/player";

// 確認に失敗したらストリームを始めずに JSON のエラー。クライアントが切断したらAIも止め、何も保存しない（request.signal を渡す）
export const POST = streamRoute(endpoints.advanceWorldNode, async ({ params, body, request }) =>
  advanceWorldNode(await currentPlayerId(), params.worldId, params.nodeId, body, { ai: getWorldLineAi(), signal: request.signal }),
);
