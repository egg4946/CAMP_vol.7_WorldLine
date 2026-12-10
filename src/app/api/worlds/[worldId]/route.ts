import { endpoints } from "@/contracts/endpoints";
import { route } from "@/server/http/route";
import { currentPlayerId } from "@/server/player";
import { getWorld } from "@/server/world";

export const GET = route(endpoints.getWorld, async ({ params }) => getWorld(await currentPlayerId(), params.worldId));
