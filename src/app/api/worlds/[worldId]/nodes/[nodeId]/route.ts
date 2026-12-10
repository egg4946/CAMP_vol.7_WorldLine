import { endpoints } from "@/contracts/endpoints";
import { route } from "@/server/http/route";
import { currentPlayerId } from "@/server/player";
import { getWorldNode } from "@/server/world";

export const GET = route(endpoints.getWorldNode, async ({ params }) => getWorldNode(await currentPlayerId(), params.worldId, params.nodeId));
