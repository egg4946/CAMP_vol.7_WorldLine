/**
 * 実機のLLMで、1ターン（runTurn）を固定のケースで動かし、使用量・429・時間を測る（設計書 6.9）。
 * APIと同じ経路（getWorldLineAi() → runTurn）を通る。AI_PROVIDER=mock なら固定データで確認する。
 *
 *   npm run try:turn -- <ケース> [回数] [ターンの間の秒数]
 *
 * ケース：
 *   normal … 選択肢から進め、世界の出来事は起こさない（ふつうのターン）
 *   heavy  … 自由入力「友人Aに能力のことを打ち明ける」、世界の出来事を必ず起こす（いちばん重いターン）
 *   streak … normal と heavy を交互に、間をあけずに続け、何ターン遊べるかを測る。最初の429で終了し、やり直さない
 *
 * normal・heavy で429になったら、結果を「失敗」として記録してから、メッセージの秒数だけ待って同じターンを1回だけやり直す
 * （やり直しの結果は別に記録し、最初の失敗を隠さない）。待つ秒数が分からない429は、やり直さずに記録して終了する。
 * 出力には、例外をまるごと出さない（コードと自分のメッセージだけ。入力や生成文を含みうるため。設計書 8.1）。
 */
import "dotenv/config";
import { samplePersona, sampleState } from "@/lib/engine/fixtures";
import { charactersFromPeople } from "@/lib/engine/relations";
import type { Choice, WorldState } from "@/lib/engine/schema";
import { seededRng } from "@/lib/engine/scoring";
import { AiError } from "@/server/ai/errors";
import type { WorldLineAi } from "@/server/ai/port";
import { aiProvider, getWorldLineAi } from "@/server/ai/provider";
import { runTurn, type TurnInput, type TurnResult } from "@/server/simulation/turn";

type CaseName = "normal" | "heavy";
const caseArg = process.argv[2];
if (caseArg !== "normal" && caseArg !== "heavy" && caseArg !== "streak") {
  console.error("使い方: npm run try:turn -- <normal|heavy|streak> [回数] [ターンの間の秒数]");
  process.exit(2);
}
const runs = Number(process.argv[3] ?? (caseArg === "streak" ? 20 : 1));
const gapSeconds = Number(process.argv[4] ?? 0);

// ───────── AI呼び出しごとの使用量と時間を記録する ─────────

type Usage = { attempt: number; max: number; prompt: number | null; cached: number | null; completion: number | null };
type CallRecord = { method: string; ms: number; usages: Usage[] };

let currentCalls: CallRecord[] = [];
let currentCall: CallRecord | null = null;
let lastLimitLine: string | null = null;

const USAGE = /^AI使用量（.+・(\d+)\/(\d+)回目）: (?:入力 (\d+)（キャッシュ (\d+)） \/ 出力 (\d+) トークン|不明)/;
const originalInfo = console.info.bind(console);
const originalWarn = console.warn.bind(console);
console.info = (...args: unknown[]) => {
  const line = String(args[0]);
  const m = USAGE.exec(line);
  if (m && currentCall) {
    const num = (v: string | undefined) => (v === undefined ? null : Number(v));
    currentCall.usages.push({ attempt: Number(m[1]), max: Number(m[2]), prompt: num(m[3]), cached: num(m[4]), completion: num(m[5]) });
    return;
  }
  originalInfo(...args);
};
console.warn = (...args: unknown[]) => {
  const line = String(args[0]);
  // 利用上限のログは数字だけ（「上限 / 使用 / 要求」）。本文は含まない
  if (line.startsWith("AIの利用上限")) lastLimitLine = line;
  originalWarn(...args);
};

/** AIの各メソッドの呼び出しを記録する（中身は変えない） */
function recorded(ai: WorldLineAi): WorldLineAi {
  const wrap = <T,>(method: string, fn: () => Promise<T>): Promise<T> => {
    const record: CallRecord = { method, ms: 0, usages: [] };
    currentCalls.push(record);
    currentCall = record;
    const started = Date.now();
    return fn().finally(() => {
      record.ms = Date.now() - started;
    });
  };
  return {
    inferPersonaFacts: (i) => ai.inferPersonaFacts(i),
    proposeWorldSetup: (i) => ai.proposeWorldSetup(i),
    createInitialWorld: (i) => ai.createInitialWorld(i),
    interpretAction: (i) => wrap("interpretAction", () => ai.interpretAction(i)),
    proposeEvents: (i) => wrap("proposeEvents", () => ai.proposeEvents(i)),
    proposeChoices: (i) => wrap("proposeChoices", () => ai.proposeChoices(i)),
    narrateTurn: (i) => {
      const record: CallRecord = { method: "narrateTurn", ms: 0, usages: [] };
      currentCalls.push(record);
      currentCall = record;
      const started = Date.now();
      return (async function* () {
        try {
          yield* ai.narrateTurn(i);
        } finally {
          record.ms = Date.now() - started;
        }
      })();
    },
  };
}

// ───────── ケース ─────────

const persona = samplePersona();

function baseState(): WorldState {
  const s = sampleState();
  s.characters.push(...charactersFromPeople(persona.people));
  return s;
}

/** sampleState から作った最初の選択肢 */
const firstChoices: Choice[] = [
  { id: "c-talk", label: "友人Aに最近の様子を聞いてみる", kind: "persona_aligned", intent: { kind: "talk", targetCharacterId: "npc-a", factId: null, approach: "normal", summary: "友人Aと話す" } },
  { id: "c-work", label: "チーム開発の課題を進める", kind: "persona_aligned", intent: { kind: "work", targetCharacterId: null, factId: null, approach: "careful", summary: "課題を進める" } },
];

function turnInput(name: CaseName, state: WorldState, choices: Choice[], seed: number): TurnInput {
  const ai = recorded(getWorldLineAi());
  const common = { ai, persona, state, choices, rng: seededRng(seed) };
  return name === "normal"
    ? { ...common, action: { type: "choice", choiceId: choices[0].id }, timeSkip: "day", worldEvent: "never" }
    : { ...common, action: { type: "free_text", text: "友人Aに能力のことを打ち明ける" }, timeSkip: "week", worldEvent: "always" };
}

type TurnReport =
  | { ok: true; result: TurnResult; worldEvent: boolean; ms: number }
  | { ok: false; code: string; message: string; retryAfter: number | null; ms: number };

async function playTurn(input: TurnInput): Promise<TurnReport> {
  currentCalls = [];
  currentCall = null;
  lastLimitLine = null;
  const started = Date.now();
  let worldEvent = false;
  try {
    const gen = runTurn(input);
    for (;;) {
      const next = await gen.next();
      if (next.done) return { ok: true, result: next.value, worldEvent, ms: Date.now() - started };
      if (next.value.type === "event_selected") worldEvent = true;
    }
  } catch (error) {
    const code = error instanceof AiError ? error.code : error instanceof Error ? error.name : "UNKNOWN";
    const message = error instanceof AiError ? error.message : "予期しないエラー";
    const wait = error instanceof AiError ? /(\d+)秒ほど/.exec(error.message) : null;
    return { ok: false, code, message, retryAfter: wait ? Number(wait[1]) : null, ms: Date.now() - started };
  }
}

function sum(values: (number | null)[]): number | null {
  return values.some((v) => v === null) ? null : values.reduce<number>((a, b) => a + (b ?? 0), 0);
}

function printReport(label: string, report: TurnReport) {
  console.log(`\n=== ${label}: ${report.ok ? "成功" : `失敗 ${report.code}: ${report.message}`} / ${(report.ms / 1000).toFixed(1)}秒 ===`);
  let firstTotal = 0;
  let allTotal = 0;
  let unknown = 0;
  for (const call of currentCalls) {
    const first = call.usages.find((u) => u.attempt === 1);
    const firstTokens = first ? sum([first.prompt, first.completion]) : null;
    // 使用量のログが1行も無い（mock など）ときは「記録なし」
    const allTokens = call.usages.length ? sum(call.usages.map((u) => sum([u.prompt, u.completion]))) : null;
    const repairs = Math.max(0, call.usages.length - 1);
    unknown += call.usages.filter((u) => u.prompt === null).length;
    firstTotal += firstTokens ?? 0;
    allTotal += allTokens ?? 0;
    const cached = first?.cached ?? null;
    console.log(
      call.usages.length === 0
        ? `- ${call.method}: 使用量の記録なし / ${(call.ms / 1000).toFixed(1)}秒`
        : `- ${call.method}: 1回目 ${firstTokens ?? "不明"}（キャッシュ ${cached ?? "不明"}） / 作り直しを含む合計 ${allTokens ?? "不明"} / 作り直し ${repairs}回 / ${(call.ms / 1000).toFixed(1)}秒`,
    );
  }
  console.log(`  使用量：1回目の合計 ${firstTotal} / 作り直しを含む合計 ${allTotal} / 不明 ${unknown}件`);
  if (lastLimitLine) console.log(`  429：${lastLimitLine}`);
  if (report.ok) {
    const { result } = report;
    console.log(`  成否 ${result.outcome} / 世界の出来事 ${report.worldEvent ? "あり" : "なし"} / 経過 ${result.elapsedDays}日`);
    console.log(`  描写（先頭100文字）：${result.narrative.slice(0, 100).replace(/\n/g, " ")}`);
  }
}

const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

console.log(`AI_PROVIDER=${aiProvider()} / ケース ${caseArg} / ${runs}回${gapSeconds > 0 ? ` / 間隔 ${gapSeconds}秒` : ""}`);

if (caseArg === "streak") {
  let state = baseState();
  let choices = firstChoices;
  let played = 0;
  for (let i = 1; i <= runs; i++) {
    const name: CaseName = i % 2 === 1 ? "normal" : "heavy";
    const report = await playTurn(turnInput(name, state, choices, i));
    printReport(`連続 ${i}ターン目（${name}）`, report);
    if (!report.ok) {
      // 最初の429（または失敗）で終了し、やり直さない
      break;
    }
    played++;
    state = report.result.state;
    choices = report.result.choices;
  }
  console.log(`\n続けて遊べたターン数：${played}`);
  process.exit(0);
}

let ok = 0;
for (let i = 1; i <= runs; i++) {
  if (i > 1 && gapSeconds > 0) await sleep(gapSeconds);
  const report = await playTurn(turnInput(caseArg, baseState(), firstChoices, i));
  printReport(`試行 ${i}/${runs}`, report);
  if (report.ok) {
    ok++;
    continue;
  }
  if (report.code !== "AI_BUSY") continue;
  if (report.retryAfter === null) {
    console.log("→ 待つ秒数が分からない429のため、やり直さずに終了します");
    break;
  }
  console.log(`→ ${report.retryAfter}秒待って、同じターンを1回だけやり直します（上の失敗はそのまま記録）`);
  await sleep(report.retryAfter);
  const retry = await playTurn(turnInput(caseArg, baseState(), firstChoices, i));
  printReport(`試行 ${i}/${runs}（やり直し）`, retry);
}
console.log(`\n成功 ${ok}/${runs}（やり直しの成功は数えない）`);
process.exit(ok === runs ? 0 : 1);
