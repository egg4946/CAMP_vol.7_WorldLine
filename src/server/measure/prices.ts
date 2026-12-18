/**
 * 測定用の単価表（1ドル150円、$/100万トークン）。2026-12-19 に各社の公式の料金ページで確認した。
 * Gemini 3.8 Flash は 2027-01-01 から単価が倍になるので、年内（2026）と1月以降（2027）の両方を持つ。
 */
import type { ChatUsage } from "@/server/ai/chat-completions";

export const YEN_PER_USD = 150;
export type PricePeriod = "2026" | "2027";

type Price = { input: number; cachedInput: number; output: number };

const PRICES: Record<string, Record<PricePeriod, Price>> = {
  // キャッシュに乗った入力の単価は確認していないので、通常の入力と同じにする（多めに見積もる）
  "gemini-3.8-flash": {
    "2026": { input: 0.75, cachedInput: 0.75, output: 3.75 },
    "2027": { input: 1.5, cachedInput: 1.5, output: 7.5 },
  },
  "gpt-6-luna": {
    "2026": { input: 0.1, cachedInput: 0.01, output: 0.5 },
    "2027": { input: 0.1, cachedInput: 0.01, output: 0.5 },
  },
};

/** 使用量の費用（円）。単価表に無いモデルは null（0として数えない） */
export function costYen(modelId: string, usage: ChatUsage, period: PricePeriod): number | null {
  const price = PRICES[modelId]?.[period];
  if (!price) return null;
  const cached = Math.min(usage.cachedPromptTokens, usage.promptTokens);
  const usd = ((usage.promptTokens - cached) * price.input + cached * price.cachedInput + usage.completionTokens * price.output) / 1e6;
  return usd * YEN_PER_USD;
}

/** 送る前に予算から確保する額（円）。入力8,000トークンと出力の上限いっぱいを、高いほうの期間の単価で見積もる */
export function estimateCallYen(modelId: string, maxOutputTokens: number): number | null {
  const usage = { promptTokens: 8000, cachedPromptTokens: 0, completionTokens: maxOutputTokens };
  const a = costYen(modelId, usage, "2026");
  const b = costYen(modelId, usage, "2027");
  return a === null || b === null ? null : Math.max(a, b);
}
