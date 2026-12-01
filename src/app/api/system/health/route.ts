import { connection } from "next/server";
import { normalizeLocalBaseUrl } from "@/server/ai/config";

/** LM Studioの接続状態とロード済みモデルを返す（デモ前の確認用） */
export async function GET(): Promise<Response> {
  await connection();
  const modelId = process.env.LM_STUDIO_MODEL_ID ?? null;
  let baseUrl: string;
  try {
    baseUrl = normalizeLocalBaseUrl(process.env.LM_STUDIO_BASE_URL);
  } catch (error) {
    return Response.json({ lmStudio: "INVALID_CONFIGURATION", message: String(error) }, { status: 500 });
  }

  try {
    const res = await fetch(`${baseUrl}/v1/models`, {
      signal: AbortSignal.timeout(3000),
      cache: "no-store",
      redirect: "error",
    });
    if (!res.ok) return Response.json({ lmStudio: "INVALID_RESPONSE", status: res.status }, { status: 502 });
    const body = (await res.json()) as { data?: Array<{ id: string }> };
    const models = body.data?.map((m) => m.id) ?? [];
    return Response.json({
      lmStudio: modelId && models.includes(modelId) ? "CONNECTED" : "MODEL_NOT_FOUND",
      configuredModel: modelId,
      availableModels: models,
    });
  } catch {
    return Response.json({ lmStudio: "UNREACHABLE", configuredModel: modelId }, { status: 503 });
  }
}
