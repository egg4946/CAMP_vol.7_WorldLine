/**
 * 同じ場面の描写を、Gemini と OpenAI（Luna）に書かせ、モデル名を伏せて読み比べる（設計書 2026-12-19-cloud-llm-design.md の 6.3）。
 *
 *   npm run try:narration
 *
 * - 場面は手で書いた固定の5つ（src/server/measure/narration-scenes.ts）。両方のモデルに同じ入力を渡す
 * - 出力：scratch/narration-<日時>.md（場面ごとに A・B の順をランダムにした描写）と、
 *   scratch/narration-<日時>.key.json（どちらがどのモデルか）。読み終えるまで key は開かない
 * - 費用は予算の記録（.measure/ai-budget.json）にサービスごとの累計で残し、足りなければその場面を飛ばす
 * - AI_PROVIDER=mock なら、固定データ（MockWorldLineAi）2つで同じファイルまで作る（経路の確認用。費用は0）
 * 読む観点：台詞が自然か、前のターンの出来事や選択が反映されているか、確定した出来事と食い違っていないか（1回でも食い違えば減点）
 */
import "dotenv/config";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadAiConfig, type LlmProvider } from "@/server/ai/config";
import { AiError, AiGateway } from "@/server/ai/gateway";
import { LlmWorldLineAi } from "@/server/ai/llm";
import { MockWorldLineAi } from "@/server/ai/mock";
import type { WorldLineAi } from "@/server/ai/port";
import { aiProvider } from "@/server/ai/provider";
import { BudgetLedger, DEFAULT_LEDGER_PATH } from "@/server/measure/budget";
import { metered } from "@/server/measure/metered";
import { NARRATION_SCENES } from "@/server/measure/narration-scenes";
import { estimateCallYen } from "@/server/measure/prices";

type Contender = { name: string; ai: WorldLineAi; meter: { ledger: BudgetLedger; modelId: string; reserveYen: number } | null };

function cloud(provider: Extract<LlmProvider, "gemini" | "openai">): Contender {
  const config = loadAiConfig(provider);
  const modelId = config.endpoint.modelId;
  return {
    name: `${provider}（${modelId}）`,
    ai: new LlmWorldLineAi(new AiGateway(config)),
    meter: { ledger: BudgetLedger.open(DEFAULT_LEDGER_PATH, provider), modelId, reserveYen: estimateCallYen(modelId, config.narrative.maxTokens) ?? 10 },
  };
}

const mock = aiProvider() === "mock";
const contenders: [Contender, Contender] = mock
  ? [
      { name: "mock-1", ai: new MockWorldLineAi(0), meter: null },
      { name: "mock-2", ai: new MockWorldLineAi(0), meter: null },
    ]
  : [cloud("gemini"), cloud("openai")];

async function narrate(ai: WorldLineAi, input: (typeof NARRATION_SCENES)[number]["input"]): Promise<string> {
  let text = "";
  for await (const part of ai.narrateTurn(input)) text += part;
  return text;
}

async function write(c: Contender, input: (typeof NARRATION_SCENES)[number]["input"]): Promise<{ text: string | null; note: string }> {
  if (!c.meter) return { text: await narrate(c.ai, input), note: "費用なし" };
  const result = await metered(c.meter, () => narrate(c.ai, input));
  if (result.status === "budget") return { text: null, note: "予算の残りが足りないので送らなかった" };
  const cost = `${result.yen2026.toFixed(3)}円（1月以降 ${result.yen2027.toFixed(3)}円）${result.unknownCalls ? `・使用量不明 ${result.unknownCalls}件` : ""}`;
  if (result.status === "error") {
    const code = result.error instanceof AiError ? result.error.code : "UNKNOWN";
    return { text: null, note: `失敗 ${code}・${cost}` };
  }
  return { text: result.value, note: cost };
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const outDir = "scratch";
mkdirSync(outDir, { recursive: true });
const md: string[] = ["# 描写の読み比べ（モデル名は伏せてある）", "", "観点：台詞が自然か／前のターンの反映／確定した出来事と食い違っていないか", ""];
const key: Record<string, { A: string; B: string }> = {};

for (const scene of NARRATION_SCENES) {
  const flip = Math.random() < 0.5;
  const [a, b] = flip ? [contenders[1], contenders[0]] : contenders;
  const ra = await write(a, scene.input);
  const rb = await write(b, scene.input);
  key[scene.id] = { A: a.name, B: b.name };
  const event = scene.input.worldEvent ? `${scene.input.worldEvent.title}（${scene.input.worldEvent.description}）` : "なし";
  md.push(`## ${scene.id}：${scene.label}`, "", `- 行動：${scene.input.action.intent.summary}（結果：${scene.input.action.outcome.level}）`, `- 確定した出来事：${event}`, "");
  md.push("### A", "", ra.text ?? `（なし：${ra.note}）`, "", "### B", "", rb.text ?? `（なし：${rb.note}）`, "");
  console.log(`${scene.id}: A ${ra.text === null ? ra.note : `${ra.text.length}字・${ra.note}`} / B ${rb.text === null ? rb.note : `${rb.text.length}字・${rb.note}`}`);
}

const mdPath = path.join(outDir, `narration-${stamp}.md`);
const keyPath = path.join(outDir, `narration-${stamp}.key.json`);
writeFileSync(mdPath, md.join("\n"));
writeFileSync(keyPath, JSON.stringify(key, null, 2));
console.log(`\n読み比べ: ${mdPath}\n対応表（読み終えてから開く）: ${keyPath}`);
if (!mock) {
  for (const p of ["gemini", "openai"] as const) console.log(`測定の予算の残り（${p}）: ${BudgetLedger.open(DEFAULT_LEDGER_PATH, p).remaining.toFixed(2)}円`);
}
