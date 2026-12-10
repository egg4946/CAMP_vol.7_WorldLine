import { endpoints } from "@/contracts/endpoints";
import { getWorldLineAi } from "@/server/ai/provider";
import { route } from "@/server/http/route";
import { currentPlayerId } from "@/server/player";
import { createWorldSetup } from "@/server/world";

// 保存はしない。クライアントが切断したらAIも止める（request.signal を渡す）
export const POST = route(endpoints.createWorldSetup, async ({ body, request }) =>
  createWorldSetup(await currentPlayerId(), body, { ai: getWorldLineAi(), signal: request.signal }),
);
