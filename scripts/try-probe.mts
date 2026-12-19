/**
 * 課金したクラウドLLM（gemini・openai）で、負荷をかける前に少額で1回ずつ確かめる（設計書 2026-12-19-cloud-llm-design.md の 2）。
 *
 *   npm run try:probe
 *
 * 1. 状態確認：APIキーとモデルIDが使えるか（トークンを使わない）
 * 2. 構造化出力：知っている事実が1件だけの状態で選択肢を作る（null も取れる列挙が1件の形。Groqで落ちたのと同じ形）。
 *    出力の上限の指定（max_tokens / max_completion_tokens）が受け付けられるかも、ここで分かる
 * 3. ストリーミング：短い描写を流し、終了理由（finish_reason）で終わり、使用量が届くか
 *
 * 費用は予算の記録（.measure/ai-budget.json）に、サービスごとの累計で残す。出力は結果・コード・トークン数・費用だけ（本文は出さない）。
 */
import "dotenv/config";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { abilityChoiceRule } from "@/lib/engine/premise";
import { checkLlm } from "@/server/ai/health";
import { AiError, getAiGateway } from "@/server/ai/gateway";
import { loadAiConfig } from "@/server/ai/config";
import { aiProvider, getWorldLineAi } from "@/server/ai/provider";
import { BudgetLedger, DEFAULT_LEDGER_PATH } from "@/server/measure/budget";
import { metered, type MeteredResult } from "@/server/measure/metered";
import { estimateCallYen } from "@/server/measure/prices";

const provider = aiProvider();
if (provider !== "gemini" && provider !== "openai") {
  console.log(`AI_PROVIDER=${provider} は対象外です（gemini・openai の事前確認だけを行います）。`);
  process.exit(0);
}

const config = loadAiConfig(provider);
const modelId = config.endpoint.modelId;
const ledger = BudgetLedger.open(DEFAULT_LEDGER_PATH, provider);
console.log(`サービス: ${provider} / モデル: ${modelId} / 測定の予算の残り: ${ledger.remaining.toFixed(2)}円`);

function describeError(error: unknown): string {
  return error instanceof AiError ? `${error.code}: ${error.message}` : error instanceof Error ? error.name : "UNKNOWN";
}

function report(label: string, result: MeteredResult<string>) {
  if (result.status === "budget") {
    console.log(`× ${label}: 予算の残りが足りないので送りませんでした`);
    return false;
  }
  const cost = `費用 ${result.yen2026.toFixed(3)}円（1月以降の単価なら ${result.yen2027.toFixed(3)}円）${result.unknownCalls ? ` / 使用量が不明な呼び出し ${result.unknownCalls}件` : ""}`;
  const first = result.firstValid === null ? "" : ` / 1回目で検証を通過: ${result.firstValid ? "はい" : "いいえ"}`;
  if (result.status === "error") {
    console.log(`× ${label}: 失敗（${describeError(result.error)}）/ 呼び出し ${result.calls}回${first} / ${cost}`);
    return false;
  }
  // 使用量が届かないと費用を数えられない（予算の記録が確保した額のままになる）ので、処理が通っても失敗にする
  if (result.calls === 0 || result.unknownCalls > 0) {
    console.log(`× ${label}: 処理は通ったが、使用量が届かなかった（${result.value} / 呼び出し ${result.calls}回 / ${cost}）`);
    return false;
  }
  console.log(`○ ${label}: ${result.value} / 呼び出し ${result.calls}回${first} / 使用量を受け取った / ${cost}`);
  return true;
}

// 1. 状態確認
const health = await checkLlm(provider);
console.log(`${health.llm === "READY" ? "○" : "×"} 状態確認: ${health.llm}`);
if (health.llm !== "READY") process.exit(1);

// 2. 構造化出力（null も取れる列挙が1件の形）
const ai = getWorldLineAi();
const state = sampleState();
const choicesOk = report(
  "構造化出力（事実が1件の選択肢）",
  await metered({ ledger, modelId, reserveYen: (estimateCallYen(modelId, config.structured.maxTokens) ?? 10) * (config.structured.repairAttempts + 1) }, async () => {
    const out = await ai.proposeChoices({
      persona: samplePersona(),
      state,
      narrative: "主人公は放課後の教室で、時間を止められることを誰にも言えずにいた。",
      previousChoiceLabels: [],
      unknownToProtagonist: null,
      abilityRule: abilityChoiceRule(state),
    });
    return `選択肢 ${out.choices.length}件`;
  }),
);

// 3. ストリーミング
const streamOk = report(
  "ストリーミング（短い描写）",
  await metered({ ledger, modelId, reserveYen: estimateCallYen(modelId, config.narrative.maxTokens) ?? 10 }, async () => {
    let chars = 0;
    for await (const part of getAiGateway(provider).streamText({ system: "日本語で短く答える。", user: "夕方の駅のホームを、2文で描写してください。" })) {
      chars += part.length;
    }
    return `本文 ${chars}字`;
  }),
);

console.log(`\n測定の予算の残り: ${BudgetLedger.open(DEFAULT_LEDGER_PATH, provider).remaining.toFixed(2)}円`);
process.exit(choicesOk && streamOk ? 0 : 1);
