import { endpoints } from "@/contracts/endpoints";
import { getWorldLineAi } from "@/server/ai/provider";
import { route } from "@/server/http/route";
import { currentPlayerId } from "@/server/player";
import { createWorld, listWorlds } from "@/server/world";

export const GET = route(endpoints.listWorlds, async () => listWorlds(await currentPlayerId()));

// クライアントが切断したらAIも止める（request.signal を渡す）
export const POST = route(endpoints.createWorld, async ({ body, request }) =>
  createWorld(await currentPlayerId(), body, { ai: getWorldLineAi(), signal: request.signal }),
);
