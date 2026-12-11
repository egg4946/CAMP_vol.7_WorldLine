import { endpoints } from "@/contracts/endpoints";
import { getWorldLineAi } from "@/server/ai/provider";
import { route } from "@/server/http/route";
import { inferPersonaFacts } from "@/server/persona";
import { currentPlayerId } from "@/server/player";

// クライアントが切断したらAIも止める（request.signal を渡す）
export const POST = route(endpoints.inferPersonaFacts, async ({ params, request }) =>
  inferPersonaFacts(await currentPlayerId(), params.personaId, { ai: getWorldLineAi(), signal: request.signal }),
);
