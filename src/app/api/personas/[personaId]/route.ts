import { endpoints } from "@/contracts/endpoints";
import { route } from "@/server/http/route";
import { updatePersona } from "@/server/persona";
import { currentPlayerId } from "@/server/player";

export const PATCH = route(endpoints.updatePersona, async ({ params, body }) => updatePersona(await currentPlayerId(), params.personaId, body));
