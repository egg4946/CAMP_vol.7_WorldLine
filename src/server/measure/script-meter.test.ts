import { afterEach, describe, expect, it, vi } from "vitest";
import { estimateCallYen } from "./prices";
import { scriptMeter, scriptReserveYen } from "./script-meter";

const usage = {
  structuredMaxTokens: 4096,
  attemptsPerStructured: 2,
  structuredCalls: 3,
  narrativeMaxTokens: 1500,
  narrativeCalls: 1,
};

describe("測定スクリプトの予算", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("構造化出力の作り直しと描写を別々の上限で見積もる", () => {
    const modelId = "gemini-3.8-flash";
    const structured = estimateCallYen(modelId, usage.structuredMaxTokens)!;
    const narrative = estimateCallYen(modelId, usage.narrativeMaxTokens)!;
    expect(scriptReserveYen({ modelId, ...usage })).toBeCloseTo(structured * 2 * 3 + narrative);
  });

  it("単価表にないモデルの費用をゼロとみなさない", () => {
    expect(scriptReserveYen({ modelId: "unknown", ...usage, narrativeCalls: 0 })).toBeNull();
  });

  it("単価表にない OpenAI モデルは測定不可とする", () => {
    vi.stubEnv("OPENAI_API_KEY", "test");
    vi.stubEnv("OPENAI_MODEL_ID", "unknown");
    vi.stubEnv("AI_STRUCTURED_STRICT", "true");
    expect(scriptMeter("openai", { structured: 3, narrative: 0 })).toEqual({ kind: "unpriced" });
  });

  it.each(["mock", "groq", "lmstudio"] as const)("%s は測定予算を使わない", (provider) => {
    expect(scriptMeter(provider, { structured: 3, narrative: 1 })).toEqual({ kind: "free" });
  });
});
