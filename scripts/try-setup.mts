/**
 * 実機のLLMで、人物像の推測 → 世界線の提案 → 初期の世界 を順に動かし、契約と検証を通るかを確かめる（設計書 2026-12-05 6章）。
 * APIと同じ経路（getWorldLineAi()）を通る。AI_PROVIDER=mock なら固定データで確認する。
 *
 *   npm run try:setup
 *
 * 失敗の条件：どれかの呼び出しが失敗した、または初期の世界の選択肢の行動の形が検証（validateIntent）を通らなかったこと。
 * 出力には、例外をまるごと出さない（コードと自分のメッセージだけ。入力や生成文を含みうるため）。
 */
import "dotenv/config";
import { CreateWorldRequest } from "@/contracts/schemas";
import { validateIntent } from "@/lib/engine/action";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { buildInitialWorld } from "@/lib/engine/relations";
import type { UserPersona } from "@/lib/engine/schema";
import { AiError } from "@/server/ai/errors";
import type { WorldLineAi } from "@/server/ai/port";
import { aiProvider, getWorldLineAi, type AiProvider } from "@/server/ai/provider";
import { metered } from "@/server/measure/metered";
import { scriptMeter } from "@/server/measure/script-meter";

// ───────── AI呼び出しの使用量を記録する（gateway のログから。本文は含まない） ─────────

const USAGE = /^AI使用量（.+・(\d+)\/(\d+)回目）: (?:入力 (\d+)（キャッシュ (\d+)） \/ 出力 (\d+) トークン|不明)/;
let usageLines: { prompt: number; completion: number }[] = [];
let unknownUsage = 0;
const originalInfo = console.info.bind(console);
console.info = (...args: unknown[]) => {
  const m = USAGE.exec(String(args[0]));
  if (!m) return originalInfo(...args);
  if (m[3] === undefined || m[5] === undefined) unknownUsage++;
  else usageLines.push({ prompt: Number(m[3]), completion: Number(m[5]) });
};

/** 使用量の表示。不明の試行があれば、分かっている分の小計で、完全な合計ではないことを書く */
function usageSummary(): string {
  const tries = usageLines.length + unknownUsage;
  if (tries === 0) return "試行 0回 / 使用量 記録なし";
  const prompt = usageLines.reduce((a, u) => a + u.prompt, 0);
  const completion = usageLines.reduce((a, u) => a + u.completion, 0);
  const known = prompt + completion;
  const usage = unknownUsage === 0 ? `${known}（入力 ${prompt}・出力 ${completion}）` : `分かっている分 ${known}（ほかに不明 ${unknownUsage}件。完全な合計ではない）`;
  return `試行 ${tries}回 / 使用量 ${usage}`;
}

async function measured<T>(label: string, fn: () => Promise<T>): Promise<T> {
  usageLines = [];
  unknownUsage = 0;
  const started = Date.now();
  const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)}秒`;
  try {
    const result = await fn();
    console.log(`\n=== ${label}: 成功 / ${elapsed()} / ${usageSummary()} ===`);
    return result;
  } catch (error) {
    const code = error instanceof AiError ? error.code : error instanceof Error ? error.name : "UNKNOWN";
    const message = error instanceof AiError ? error.message : "予期しないエラー";
    // 失敗した呼び出しも、試行数・使用量・所要時間を残す（最初の失敗を隠さない）
    console.error(`\n=== ${label}: 失敗 ${code}: ${message} / ${elapsed()} / ${usageSummary()} ===`);
    throw error;
  }
}

async function runSetup(ai: WorldLineAi, provider: AiProvider): Promise<boolean> {
  const persona = samplePersona();
  const { premise, currentDate } = sampleState();
  console.log(`AI_PROVIDER=${provider} / premise「${premise}」`);

  const inferred = await measured("人物像の推測（inferPersonaFacts）", () => ai.inferPersonaFacts({ persona }));
  console.log(`  推測した項目 ${inferred.facts.length}件：${inferred.facts.map((f) => f.category).join("・") || "なし"}`);

  const proposal = await measured("世界線の提案（proposeWorldSetup）", () => ai.proposeWorldSetup({ persona, premise }));
  console.log(`  タイトル「${proposal.title}」 / ルール ${proposal.rules.length}件 / 質問 ${proposal.questions.length}問`);

  // 提案を編集せずに、そのまま作成リクエストへ渡せること（画面は提案をそのまま送れる。設計書 2026-12-05 5.3）
  const request = CreateWorldRequest.safeParse({
    personaId: persona.id,
    title: proposal.title,
    premise,
    rules: proposal.rules,
    answers: proposal.questions.map((q) => ({ questionText: q.text, answer: q.options[0] })),
  });
  console.log(`  作成リクエストにそのまま渡せるか：${request.success ? "はい" : "いいえ"}`);
  if (!request.success) {
    console.error("→ 失敗: 提案を作成リクエストにそのまま渡せません");
    return false;
  }

  // 各質問の最初の選択肢を回答として、人物像の項目（本人の入力・確認済み）に足す（createWorld と同じ扱い）
  const answered: UserPersona = {
    ...persona,
    facts: [
      ...persona.facts,
      ...proposal.questions.map((q, i) => ({ id: `answer-${i + 1}`, category: "tendency" as const, content: `${q.text} → ${q.options[0]}`, source: "user" as const, status: "confirmed" as const })),
    ],
  };
  const rules = proposal.rules.map((r, i) => ({ id: `rule-${i + 1}`, description: r.description }));
  const setup = { persona: answered, title: proposal.title, premise, rules, startDate: currentDate };
  const initial = await measured("初期の世界（createInitialWorld）", () => ai.createInitialWorld(setup));
  const { state, choices } = buildInitialWorld(initial, setup);
  const invalid = choices.filter((c) => validateIntent(c.intent, state).length > 0);
  console.log(`  追加の人物 ${initial.characters.length}人 / 事実 ${initial.facts.length}件 / 選択肢 ${choices.length}件（検証を通らない行動の形 ${invalid.length}件）`);
  console.log(`  能力：${state.protagonist.abilities.join("・") || "なし"} / 能力を使う選択肢 ${choices.filter((c) => c.intent.kind === "use_ability").length}件`);
  console.log(`  導入文（先頭100文字）：${initial.openingNarrative.slice(0, 100).replace(/\n/g, " ")}`);

  if (invalid.length > 0) {
    console.error("→ 失敗: 検証を通らない選択肢があります");
    return false;
  }
  return true;
}

async function main(): Promise<number> {
  let provider: AiProvider;
  let meter: ReturnType<typeof scriptMeter>;
  let ai: WorldLineAi;
  try {
    provider = aiProvider();
    meter = scriptMeter(provider, { structured: 3, narrative: 0 });
    if (meter.kind === "unpriced") {
      console.error("モデルの単価が分からないので送りませんでした。");
      return 1;
    }
    ai = getWorldLineAi();
  } catch (error) {
    const code = error instanceof AiError ? error.code : error instanceof Error ? error.name : "UNKNOWN";
    console.error(`AIの初期化に失敗しました（${code}）。AIの設定と測定予算の記録を確認してください。`);
    return 1;
  }

  let success: boolean;
  if (meter.kind === "metered") {
    const result = await metered(meter, () => runSetup(ai, provider));
    if (result.status === "budget") {
      console.error("予算の残りが足りないので送りませんでした。");
    } else {
      const unknown = result.unknownCalls
        ? ` / 使用量不明 ${result.unknownCalls}件（予約額 ${meter.reserveYen.toFixed(3)}円を計上）`
        : "";
      console.log(`費用（分かっている分）: ${result.yen2026.toFixed(3)}円（1月以降 ${result.yen2027.toFixed(3)}円）${unknown}`);
    }
    console.log(`測定の予算の残り: ${meter.ledger.remaining.toFixed(2)}円`);
    if (result.status === "error") throw result.error;
    success = result.status === "ok" && result.value;
  } else {
    success = await runSetup(ai, provider);
  }

  if (!success) return 1;
  console.log("\n成功：3つとも契約と検証を通りました");
  return 0;
}

let exitCode: number;
try {
  exitCode = await main();
} catch (error) {
  const code = error instanceof AiError ? error.code : error instanceof Error ? error.name : "UNKNOWN";
  console.error(`測定に失敗しました（${code}）。AIの設定と測定予算の記録を確認してください。`);
  exitCode = 1;
} finally {
  console.info = originalInfo;
}
process.exit(exitCode);
