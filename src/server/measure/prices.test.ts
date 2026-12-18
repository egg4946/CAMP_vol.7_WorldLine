import { describe, expect, it } from "vitest";
import { YEN_PER_USD, costYen, estimateCallYen } from "./prices";

const usage = (promptTokens: number, completionTokens: number, cachedPromptTokens = 0) => ({ promptTokens, cachedPromptTokens, completionTokens });

describe("costYen", () => {
  it("Gemini 3.8 Flash は年内 入力$0.75・出力$3.75（100万トークンあたり）、1月以降は倍", () => {
    expect(costYen("gemini-3.8-flash", usage(7000, 2500), "2026")).toBeCloseTo(((7000 * 0.75 + 2500 * 3.75) / 1e6) * YEN_PER_USD);
    expect(costYen("gemini-3.8-flash", usage(7000, 2500), "2027")).toBeCloseTo(((7000 * 1.5 + 2500 * 7.5) / 1e6) * YEN_PER_USD);
    expect(YEN_PER_USD).toBe(150);
  });

  it("GPT-6 Luna は入力$0.10・出力$0.50、キャッシュに乗った入力は$0.01", () => {
    expect(costYen("gpt-6-luna", usage(7000, 2500, 2000), "2026")).toBeCloseTo(((5000 * 0.1 + 2000 * 0.01 + 2500 * 0.5) / 1e6) * YEN_PER_USD);
  });

  it("単価表に無いモデルは null（0として数えない）", () => {
    expect(costYen("openai/gpt-oss-120b", usage(10, 10), "2026")).toBeNull();
  });
});

describe("estimateCallYen（送る前に確保する額）", () => {
  it("入力8,000トークンと出力の上限いっぱいを、高いほうの期間の単価で見積もる", () => {
    expect(estimateCallYen("gemini-3.8-flash", 4096)).toBeCloseTo(((8000 * 1.5 + 4096 * 7.5) / 1e6) * YEN_PER_USD);
  });

  it("単価表に無いモデルは null", () => {
    expect(estimateCallYen("unknown", 100)).toBeNull();
  });
});
