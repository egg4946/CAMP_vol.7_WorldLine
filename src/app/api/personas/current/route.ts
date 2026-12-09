import { endpoints } from "@/contracts/endpoints";
import { route } from "@/server/http/route";
import { getCurrentPersona } from "@/server/persona";
import { currentPlayerId } from "@/server/player";

export const GET = route(endpoints.getCurrentPersona, async () => getCurrentPersona(await currentPlayerId()));
