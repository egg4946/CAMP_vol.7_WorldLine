import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BudgetLedger } from "./budget";
import { metered } from "./metered";
import { costYen } from "./prices";

/** onAiCall に記録を流す代わりに、記録を返す偽の呼び出し */
type Emit = (r: { usage: { promptTokens: number; cachedPromptTokens: number; completionTokens: number } | null; valid: boolean | null }) => void;

const ledger = () => BudgetLedger.open(path.join(mkdtempSync(path.join(tmpdir(), "wl-metered-")), "b.json"), "gemini");
const usage = { promptTokens: 1000, cachedPromptTokens: 0, completionTokens: 500 };

describe("metered", () => {
  it("確保してから呼び、呼び出しの記録から実際の額で精算する", async () => {
    const book = ledger();
    const got = await metered({ ledger: book, modelId: "gemini-3.8-flash", reserveYen: 5, now: new Date("2026-12-19") }, async (emit: Emit) => {
      emit({ usage, valid: true });
      return "ok";
    });
    const yen = costYen("gemini-3.8-flash", usage, "2026")!;
    expect(got).toMatchObject({ status: "ok", value: "ok", yen2026: yen, unknownCalls: 0, calls: 1, firstValid: true });
    expect(book.spent).toBeCloseTo(yen);
  });

  it("使用量が分からない呼び出しが混ざると、確保した額をそのまま使ったことにする", async () => {
    const book = ledger();
    const got = await metered({ ledger: book, modelId: "gemini-3.8-flash", reserveYen: 5, now: new Date("2026-12-19") }, async (emit: Emit) => {
      emit({ usage: null, valid: null });
      return 1;
    });
    expect(got).toMatchObject({ status: "ok", unknownCalls: 1 });
    expect(book.spent).toBe(5);
  });

  it("予算が足りなければ呼ばずに budget を返す", async () => {
    const book = ledger();
    let called = false;
    const got = await metered({ ledger: book, modelId: "gemini-3.8-flash", reserveYen: 1000, now: new Date("2026-12-19") }, async () => {
      called = true;
    });
    expect(got.status).toBe("budget");
    expect(called).toBe(false);
  });

  it("失敗しても、それまでの記録で精算して error を返す", async () => {
    const book = ledger();
    const got = await metered({ ledger: book, modelId: "gemini-3.8-flash", reserveYen: 5, now: new Date("2026-12-19") }, async (emit: Emit) => {
      emit({ usage, valid: false });
      throw new Error("x");
    });
    expect(got).toMatchObject({ status: "error", firstValid: false });
    expect(book.spent).toBeCloseTo(costYen("gemini-3.8-flash", usage, "2026")!);
  });
});
