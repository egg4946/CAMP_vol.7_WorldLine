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
import { aiProvider, getWorldLineAi } from "@/server/ai/provider";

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
    process.exit(1);
  }
}

// ───────── 実行 ─────────

// AIの初期化（設定の読み込み）も例外処理に含める。設定の誤りでも、スタックではなく自分のメッセージだけを出す
let ai: WorldLineAi;
let provider: string;
try {
  provider = aiProvider();
  ai = getWorldLineAi();
} catch (error) {
  const code = error instanceof AiError ? error.code : error instanceof Error ? error.name : "UNKNOWN";
  console.error(`AIの初期化に失敗しました（${code}）。.env の AI_PROVIDER と、その接続先の設定を確認してください。`);
  process.exit(1);
}
const persona: UserPersona = samplePersona();
const premise = sampleState().premise;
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
  process.exit(1);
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
const setup = { persona: answered, title: proposal.title, premise, rules, startDate: sampleState().currentDate };
const initial = await measured("初期の世界（createInitialWorld）", () => ai.createInitialWorld(setup));
const { state, choices } = buildInitialWorld(initial, setup);
const invalid = choices.filter((c) => validateIntent(c.intent, state).length > 0);
console.log(`  追加の人物 ${initial.characters.length}人 / 事実 ${initial.facts.length}件 / 選択肢 ${choices.length}件（検証を通らない行動の形 ${invalid.length}件）`);
console.log(`  導入文（先頭100文字）：${initial.openingNarrative.slice(0, 100).replace(/\n/g, " ")}`);

if (invalid.length > 0) {
  console.error("→ 失敗: 検証を通らない選択肢があります");
  process.exit(1);
}
console.log("\n成功：3つとも契約と検証を通りました");
process.exit(0);
