import { endpoints } from "@/contracts/endpoints";
import { route } from "@/server/http/route";
import { updatePersonaFact } from "@/server/persona";
import { currentPlayerId } from "@/server/player";

export const PATCH = route(endpoints.updatePersonaFact, async ({ params, body }) =>
  updatePersonaFact(await currentPlayerId(), params.personaId, params.factId, body),
);
