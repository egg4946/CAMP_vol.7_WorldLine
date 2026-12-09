import { endpoints } from "@/contracts/endpoints";
import { route } from "@/server/http/route";
import { createPersona } from "@/server/persona";
import { ensurePlayerId } from "@/server/player";

export const POST = route(endpoints.createPersona, async ({ body }) => createPersona(await ensurePlayerId(), body));
