/**
 * 測定に使うAIの費用を、サービスごとの累計でファイルに記録する（設計書 2026-12-19-cloud-llm-design.md の 4.5）。
 * 予算は課金した時点からの総額1,000円で、そのうち測定に使ってよいのは Gemini 150円・OpenAI 50円。
 * どの測定スクリプトも同じファイルを使い、送る前に見積もり分を確保し（すぐ使ったことにする）、終わったら実際の額で精算する。
 * 途中で止まっても、確保した分は使ったことのまま残る（多めに数える）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

export type MeasuredProvider = "gemini" | "openai";

export const MEASURE_BUDGET_YEN: Record<MeasuredProvider, number> = { gemini: 150, openai: 50 };

/** 記録ファイルの既定の場所（コミットしない） */
export const DEFAULT_LEDGER_PATH = path.join(".measure", "ai-budget.json");

const LedgerFile = z.object({ spentYen: z.object({ gemini: z.number(), openai: z.number() }) });
type Ledger = z.infer<typeof LedgerFile>;

function readLedger(file: string): Ledger {
  if (!existsSync(file)) return { spentYen: { gemini: 0, openai: 0 } };
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    json = undefined;
  }
  const parsed = LedgerFile.safeParse(json);
  if (!parsed.success) throw new Error(`予算の記録（${file}）を読めません。中身を確かめてから測定してください。`);
  return parsed.data;
}

/**
 * 読むとき・書くときは毎回ファイルの最新の中身を使う（同じファイルを Gemini と OpenAI の両方で開いても、
 * もう一方の支出を古い値で上書きしない）。測定は1つずつ順に動かす前提（別々のプロセスで同時に動かさない）
 */
export class BudgetLedger {
  private constructor(
    private readonly file: string,
    private readonly provider: MeasuredProvider,
    private readonly limitYen: number,
  ) {}

  /** 開くときにファイルを読んで確かめる（壊れていたら失敗させる） */
  static open(file: string, provider: MeasuredProvider, limitYen = MEASURE_BUDGET_YEN[provider]): BudgetLedger {
    readLedger(file);
    return new BudgetLedger(file, provider, limitYen);
  }

  get spent(): number {
    return readLedger(this.file).spentYen[this.provider];
  }

  get remaining(): number {
    return this.limitYen - this.spent;
  }

  /** 見積もり分を確保する。残りが足りなければ確保せず false（呼び出し側は送らない） */
  reserve(yen: number): boolean {
    if (yen > this.remaining) return false;
    this.add(yen);
    return true;
  }

  /** 確保した分を実際の額で精算する。使用量が分からなければ（null）、確保した額を使ったことのままにする */
  settle(reservedYen: number, actualYen: number | null): void {
    if (actualYen === null) return;
    this.add(actualYen - reservedYen);
  }

  private add(yen: number) {
    const data = readLedger(this.file);
    data.spentYen[this.provider] = Math.max(0, data.spentYen[this.provider] + yen);
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(data, null, 2));
  }
}
