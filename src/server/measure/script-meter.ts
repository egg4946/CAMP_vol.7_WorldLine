import { loadAiConfig, type AiProvider } from "@/server/ai/config";
import { BudgetLedger, DEFAULT_LEDGER_PATH } from "./budget";
import { estimateCallYen } from "./prices";

export function scriptReserveYen(input: {
  modelId: string;
  structuredMaxTokens: number;
  attemptsPerStructured: number;
  structuredCalls: number;
  narrativeMaxTokens: number;
  narrativeCalls: number;
}): number | null {
  const structured = estimateCallYen(input.modelId, input.structuredMaxTokens);
  const narrative = estimateCallYen(input.modelId, input.narrativeMaxTokens);
  if (structured === null || narrative === null) return null;
  return structured * input.attemptsPerStructured * input.structuredCalls + narrative * input.narrativeCalls;
}

export function scriptMeter(provider: AiProvider, calls: { structured: number; narrative: number }):
  | { kind: "free" }
  | { kind: "unpriced" }
  | { kind: "metered"; ledger: BudgetLedger; modelId: string; reserveYen: number } {
  if (provider !== "gemini" && provider !== "openai") return { kind: "free" };

  const config = loadAiConfig(provider);
  const modelId = config.endpoint.modelId;
  const reserveYen = scriptReserveYen({
    modelId,
    structuredMaxTokens: config.structured.maxTokens,
    attemptsPerStructured: config.structured.repairAttempts + 1,
    structuredCalls: calls.structured,
    narrativeMaxTokens: config.narrative.maxTokens,
    narrativeCalls: calls.narrative,
  });
  if (reserveYen === null) return { kind: "unpriced" };
  return { kind: "metered", ledger: BudgetLedger.open(DEFAULT_LEDGER_PATH, provider), modelId, reserveYen };
}
