/**
 * 測定スクリプトのAI呼び出しを、予算の確保 → 実行 → 精算で包む。
 * 呼び出しの使用量は gateway の onAiCall で受け取る（順番に1つずつ動かす前提。同時に動かすと記録が混ざる）。
 */
import type { ChatUsage } from "@/server/ai/chat-completions";
import { onAiCall } from "@/server/ai/gateway";
import type { BudgetLedger } from "./budget";
import { costYen, type PricePeriod } from "./prices";

type CallEvent = { usage: ChatUsage | null; valid: boolean | null };

export type MeteredResult<T> =
  | ({ status: "ok"; value: T } & Spent)
  | ({ status: "error"; error: unknown } & Spent)
  | { status: "budget" };

type Spent = {
  /** 分かっている分の費用（円）。使用量が不明な呼び出しは足さない */
  yen2026: number;
  yen2027: number;
  calls: number;
  unknownCalls: number;
  /** 最初の呼び出しが zod の検証を通ったか（構造化出力でなければ null） */
  firstValid: boolean | null;
};

/**
 * fn には、記録を手で流すための emit を渡す（テスト用）。実際の呼び出しの記録は onAiCall から自動で集まる。
 */
export async function metered<T>(
  options: { ledger: BudgetLedger; modelId: string; reserveYen: number; now?: Date },
  fn: (emit: (event: CallEvent) => void) => Promise<T>,
): Promise<MeteredResult<T>> {
  const { ledger, modelId, reserveYen } = options;
  if (!ledger.reserve(reserveYen)) return { status: "budget" };

  const events: CallEvent[] = [];
  const off = onAiCall((record) => events.push({ usage: record.usage, valid: record.valid }));
  const settle = (): Spent => {
    off();
    const period: PricePeriod = (options.now ?? new Date()) < new Date("2027-01-01T00:00:00+09:00") ? "2026" : "2027";
    let yen2026 = 0;
    let yen2027 = 0;
    let unknownCalls = 0;
    let priced = true;
    for (const e of events) {
      if (!e.usage) {
        unknownCalls++;
        continue;
      }
      const a = costYen(modelId, e.usage, "2026");
      const b = costYen(modelId, e.usage, "2027");
      if (a === null || b === null) priced = false;
      yen2026 += a ?? 0;
      yen2027 += b ?? 0;
    }
    // 使用量が1件でも分からない・単価が分からないなら、確保した額を使ったことのままにする
    ledger.settle(reserveYen, unknownCalls === 0 && priced ? (period === "2026" ? yen2026 : yen2027) : null);
    return { yen2026, yen2027, calls: events.length, unknownCalls, firstValid: events[0]?.valid ?? null };
  };

  try {
    const value = await fn((event) => events.push(event));
    return { status: "ok", value, ...settle() };
  } catch (error) {
    return { status: "error", error, ...settle() };
  }
}
