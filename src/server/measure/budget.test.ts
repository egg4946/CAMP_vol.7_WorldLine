import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BudgetLedger, MEASURE_BUDGET_YEN } from "./budget";

const tempFile = () => path.join(mkdtempSync(path.join(tmpdir(), "wl-budget-")), "ai-budget.json");

describe("BudgetLedger（サービスごとの累計）", () => {
  it("測定の上限は Gemini 150円・OpenAI 50円", () => {
    expect(MEASURE_BUDGET_YEN).toEqual({ gemini: 150, openai: 50 });
  });

  it("確保した額はすぐ使ったことにし、精算で実際の額に直す。ファイルに残り、次に開いても続きから数える", () => {
    const file = tempFile();
    const ledger = BudgetLedger.open(file, "gemini");
    expect(ledger.reserve(3)).toBe(true);
    expect(ledger.spent).toBe(3);
    ledger.settle(3, 1.25);
    expect(ledger.spent).toBeCloseTo(1.25);
    const again = BudgetLedger.open(file, "gemini");
    expect(again.spent).toBeCloseTo(1.25);
    expect(again.remaining).toBeCloseTo(148.75);
  });

  it("使用量が分からなければ、確保した額をそのまま使ったことにする", () => {
    const ledger = BudgetLedger.open(tempFile(), "openai");
    ledger.reserve(2);
    ledger.settle(2, null);
    expect(ledger.spent).toBe(2);
  });

  it("残りが足りなければ確保できず（false）、使った額は変わらない", () => {
    const file = tempFile();
    const ledger = BudgetLedger.open(file, "openai");
    expect(ledger.reserve(49)).toBe(true);
    expect(ledger.reserve(2)).toBe(false);
    expect(ledger.spent).toBe(49);
  });

  it("サービスごとに別に数える", () => {
    const file = tempFile();
    BudgetLedger.open(file, "gemini").reserve(10);
    expect(BudgetLedger.open(file, "openai").spent).toBe(0);
    expect(JSON.parse(readFileSync(file, "utf8")).spentYen).toEqual({ gemini: 10, openai: 0 });
  });

  it("ファイルが壊れていたら、使いすぎないよう開くのを失敗させる", () => {
    const file = tempFile();
    writeFileSync(file, "{broken");
    expect(() => BudgetLedger.open(file, "gemini")).toThrow("予算の記録");
  });
});

describe("BudgetLedger（同じファイルを2つのサービスで開く）", () => {
  it("確保と精算を交互にしても、もう一方の支出を消さない", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "wl-budget-both-")), "b.json");
    const gemini = BudgetLedger.open(file, "gemini");
    const openai = BudgetLedger.open(file, "openai");
    expect(gemini.reserve(10)).toBe(true);
    expect(openai.reserve(5)).toBe(true);
    gemini.settle(10, 3);
    openai.settle(5, 2);
    expect(BudgetLedger.open(file, "gemini").spent).toBeCloseTo(3);
    expect(BudgetLedger.open(file, "openai").spent).toBeCloseTo(2);
  });

  it("残りは、ほかの開き方で増えた支出も含めて最新のファイルから数える", () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "wl-budget-fresh-")), "b.json");
    const first = BudgetLedger.open(file, "openai");
    const second = BudgetLedger.open(file, "openai");
    expect(second.reserve(40)).toBe(true);
    expect(first.remaining).toBeCloseTo(10);
    expect(first.reserve(20)).toBe(false);
  });
});
