import { endpoints } from "@/contracts/endpoints";
import { route } from "@/server/http/route";
import { createPersonaFact } from "@/server/persona";
import { currentPlayerId } from "@/server/player";

export const POST = route(endpoints.createPersonaFact, async ({ params, body }) =>
  createPersonaFact(await currentPlayerId(), params.personaId, body),
);
