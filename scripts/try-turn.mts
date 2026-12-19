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
 *   reaction … 選択肢から目立つ行動（能力を大胆に使う）、1週間進め、世界の出来事を必ず起こす。固定の乱数の種で、出来事は行動への反応になる。
 *              描写の全文・選択肢・採用された出来事を出す（描写の質を見るため。回数によらず毎回同じ最初の状態から始まる）。
 *              ターンの完走とは別に「反応の採用」を数え、反応の出来事が採用されなかった回があれば終了コードを 1 にする
 *   premise … 丸2ターン出番がなかった能力の出来事が採用されるか確かめる。採用されなければ失敗、429でもやり直さない
 *
 * normal・heavy・reaction で429になったら、結果を「失敗」として記録してから、Retry-After の秒数だけ待って同じターンを1回だけやり直す
 * （やり直しの結果は別に記録し、最初の失敗を隠さない）。待つ秒数が分からない429は、やり直さずに記録して終了する。
 * 出力には、例外をまるごと出さない（コードと自分のメッセージだけ。入力や生成文を含みうるため。設計書 8.1）。
 */
import "dotenv/config";
import { validateIntent } from "@/lib/engine/action";
import type { WorldState } from "@/lib/engine/schema";
import type { WorldEventSeed } from "@/lib/engine/world-events";
import { AiError } from "@/server/ai/errors";
import type { WorldLineAi } from "@/server/ai/port";
import { aiProvider, getWorldLineAi } from "@/server/ai/provider";
import type { BudgetLedger } from "@/server/measure/budget";
import { metered } from "@/server/measure/metered";
import { scriptMeter } from "@/server/measure/script-meter";
import { runTurn, type TurnResult } from "@/server/simulation/turn";
import { baseState, firstChoices, turnInput, type CaseName } from "./try-turn-cases.mjs";

const caseArg = process.argv[2];
if (caseArg !== "normal" && caseArg !== "heavy" && caseArg !== "reaction" && caseArg !== "premise" && caseArg !== "streak") {
  console.error("使い方: npm run try:turn -- <normal|heavy|reaction|premise|streak> [回数] [ターンの間の秒数]");
  process.exit(2);
}
const runs = Number(process.argv[3] ?? (caseArg === "streak" ? 20 : 1));
const gapSeconds = Number(process.argv[4] ?? 0);
if (!Number.isSafeInteger(runs) || runs < 1 || !Number.isFinite(gapSeconds) || gapSeconds < 0) {
  console.error("回数には1以上の整数、間隔には0以上の秒数を指定してください");
  process.exit(2);
}
const provider = aiProvider();
let ledger: BudgetLedger | undefined;

// ───────── AI呼び出しごとの使用量と時間を記録する ─────────

type Usage = { attempt: number; max: number; prompt: number | null; cached: number | null; completion: number | null };
type CallRecord = { method: string; ms: number; usages: Usage[] };

let currentCalls: CallRecord[] = [];
let currentCall: CallRecord | null = null;
let lastLimitLine: string | null = null;
/** 世界の出来事のタネ（プログラムが決めたもの。描写の確認に出す） */
let lastSeed: WorldEventSeed | null = null;
/** 描写が終わった時刻（描写の終わりから選択肢が出るまでの、プレイヤーが待つ時間を測るため） */
let narrativeEndedAt: number | null = null;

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
    proposeEvents: (i) => {
      lastSeed = i.seed;
      return wrap("proposeEvents", () => ai.proposeEvents(i));
    },
    proposeChoices: (i) => wrap("proposeChoices", () => ai.proposeChoices(i)),
    detectCastChanges: (i) => wrap("detectCastChanges", () => ai.detectCastChanges(i)),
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
          narrativeEndedAt = Date.now();
        }
      })();
    },
  };
}

// ───────── ケース（入力は try-turn-cases.mts） ─────────

type TurnReport =
  | { ok: true; result: TurnResult; worldEvent: boolean; ms: number; afterNarrativeMs: number | null }
  | { ok: false; code: string; message: string; retryAfter: number | null; ms: number };

async function playTurn(input: ReturnType<typeof turnInput>): Promise<TurnReport> {
  currentCalls = [];
  currentCall = null;
  lastLimitLine = null;
  lastSeed = null;
  narrativeEndedAt = null;
  const started = Date.now();
  const fail = (code: string, message: string, retryAfter: number | null = null): TurnReport =>
    ({ ok: false, code, message, retryAfter, ms: Date.now() - started });

  // 無効な選択肢は runTurn が読み替えるため、予約した構造化呼び出しの回数を超えてしまう。
  const { action } = input;
  if (action.type === "choice") {
    const choice = input.choices.find((c) => c.id === action.choiceId);
    if (!choice || validateIntent(choice.intent, input.state).length > 0) {
      return fail("INVALID_CHOICE", "今の状態で使えない選択肢のため送信しません");
    }
  }

  const run = async (): Promise<TurnReport> => {
    let worldEvent = false;
    const gen = runTurn({ ...input, ai: recorded(getWorldLineAi()) });
    for (;;) {
      const next = await gen.next();
      if (next.done) {
        const ended = Date.now();
        return { ok: true, result: next.value, worldEvent, ms: ended - started, afterNarrativeMs: narrativeEndedAt === null ? null : ended - narrativeEndedAt };
      }
      if (next.value.type === "event_selected") worldEvent = true;
    }
  };

  try {
    const meter = scriptMeter(provider, { structured: action.type === "free_text" ? 4 : 3, narrative: 1 });
    if (meter.kind === "free") return await run();
    if (meter.kind === "unpriced") return fail("UNPRICED", "単価が分からないので送信しません");
    ledger = meter.ledger;
    const result = await metered(meter, run);
    if (result.status === "budget") return fail("BUDGET", "予算の残りが足りないので送信しません");
    if (result.status === "error") throw result.error;
    return result.value;
  } catch (error) {
    const code = error instanceof AiError ? error.code : error instanceof Error ? error.name : "UNKNOWN";
    const message = error instanceof AiError ? error.message : "予期しないエラー";
    // 待つ秒数は表示文を解析せず、数値のまま受け取る（小数もある）
    const retryAfter = error instanceof AiError ? error.retryAfterSeconds : null;
    return fail(code, message, retryAfter);
  }
}

function budgetBlocked(report: TurnReport): boolean {
  return !report.ok && (report.code === "BUDGET" || report.code === "UNPRICED");
}

function printBudget() {
  if (ledger) console.log(`\n測定の予算の残り（${provider}）: ${ledger.remaining.toFixed(2)}円`);
}

/**
 * 試行ごとの使用量を「分かっている分の小計」と「不明（429などで返らなかった）の件数」に分けて数える。
 * 不明が1件でもあれば、小計は完全な合計ではない（不明を0として足さない）。
 */
function tally(usages: Usage[]): { known: number; unknown: number; prompt: number; completion: number } {
  let known = 0;
  let unknown = 0;
  let prompt = 0;
  let completion = 0;
  for (const u of usages) {
    if (u.prompt === null || u.completion === null) {
      unknown++;
      continue;
    }
    known += u.prompt + u.completion;
    prompt += u.prompt;
    completion += u.completion;
  }
  return { known, unknown, prompt, completion };
}

/** 「小計」の表示。不明があれば、完全な合計ではないことを書く */
function formatTally(t: { known: number; unknown: number }): string {
  return t.unknown === 0 ? `${t.known}` : `分かっている分 ${t.known}（ほかに不明 ${t.unknown}件。完全な合計ではない）`;
}

/** このターンに採用された世界の出来事（無ければ undefined。候補がすべて検証で落ちた） */
function adoptedEvent(start: WorldState, result: TurnResult) {
  return result.state.eventHistory.find((e) => e.turn === start.turn + 1 && e.outcome === null);
}

/** 行動への反応のタネで、出来事が採用されたか（ターンの完走とは別に数える。reaction のケース） */
function reactionAdopted(start: WorldState, result: TurnResult): boolean {
  return lastSeed?.reactsToAction === true && adoptedEvent(start, result) !== undefined;
}

/** 描写の質を見るための詳しい出力：描写の全文・次の選択肢・採用された出来事 */
function printDetails(start: WorldState, result: TurnResult) {
  const event = adoptedEvent(start, result);
  console.log("  --- 採用された世界の出来事 ---");
  if (!event) {
    console.log("  なし（候補がすべて検証で落ちた）");
  } else {
    const hours = (Date.parse(event.at) - Date.parse(start.currentDate)) / 3_600_000;
    console.log(`  タイトル：${event.title}`);
    console.log(`  カテゴリ：${event.category}`);
    console.log(`  要約：${event.summary}`);
    console.log(`  原因：${event.causeEventIds.join(", ") || "なし"} / 日時：${event.at}（開始から${hours}時間後）`);
  }
  console.log(`  タネ：反応 ${lastSeed?.reactsToAction ? "あり" : "なし"} / 主人公のいない場面 ${lastSeed?.withoutProtagonist ? "はい" : "いいえ"} / 人物 ${lastSeed?.characterIds.join(", ") || "なし"}`);
  console.log(`  --- 描写（全文・${result.narrative.length}字） ---`);
  console.log(result.narrative);
  console.log("  --- 次の選択肢 ---");
  for (const c of result.choices) console.log(`  ・${c.label}（${c.label.length}字 / ${c.kind} / ${c.intent.kind}・${c.intent.approach}）`);
}

function printReport(label: string, report: TurnReport, start?: WorldState) {
  console.log(`\n=== ${label}: ${report.ok ? "成功" : `失敗 ${report.code}: ${report.message}`} / ${(report.ms / 1000).toFixed(1)}秒 ===`);
  const firstAll: Usage[] = [];
  const all: Usage[] = [];
  for (const call of currentCalls) {
    const first = call.usages.filter((u) => u.attempt === 1);
    firstAll.push(...first);
    all.push(...call.usages);
    if (call.usages.length === 0) {
      // 使用量のログが1行も無い（mock など）
      console.log(`- ${call.method}: 使用量の記録なし / ${(call.ms / 1000).toFixed(1)}秒`);
      continue;
    }
    const f = tally(first);
    const cached = first[0]?.cached ?? null;
    const split = f.unknown === 0 && first.length > 0 ? `、入力 ${f.prompt}・出力 ${f.completion}` : "";
    console.log(
      `- ${call.method}: 1回目 ${formatTally(f)}（キャッシュ ${cached ?? "不明"}${split}） / 作り直しを含む ${formatTally(tally(call.usages))} / 作り直し ${Math.max(0, call.usages.length - 1)}回 / ${(call.ms / 1000).toFixed(1)}秒`,
    );
  }
  console.log(all.length === 0
    ? "  使用量：記録なし"
    : `  使用量：1回目の合計 ${formatTally(tally(firstAll))} / 作り直しを含む ${formatTally(tally(all))}`);
  if (lastLimitLine) console.log(`  429：${lastLimitLine}`);
  if (report.ok) {
    const { result } = report;
    console.log(`  成否 ${result.outcome} / 世界の出来事 ${report.worldEvent ? "あり" : "なし"} / 経過 ${result.elapsedDays}日`);
    if (report.afterNarrativeMs !== null) console.log(`  描写の終わりから選択肢が出るまで：${(report.afterNarrativeMs / 1000).toFixed(1)}秒`);
    if (start) {
      const before = new Set(start.characters.map((c) => c.id));
      const after = new Set(result.state.characters.map((c) => c.id));
      const joined = result.state.characters.filter((c) => !before.has(c.id)).map((c) => `${c.name}（${c.role}）`);
      const left = start.characters.filter((c) => !after.has(c.id)).map((c) => c.name);
      console.log(`  顔ぶれ：加入 ${joined.join("、") || "なし"} / 退場 ${left.join("、") || "なし"}`);
    }
    if (start) printDetails(start, result);
    else console.log(`  描写（先頭100文字）：${result.narrative.slice(0, 100).replace(/\n/g, " ")}`);
  }
}

const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));

console.log(`AI_PROVIDER=${provider} / ケース ${caseArg} / ${runs}回${gapSeconds > 0 ? ` / 間隔 ${gapSeconds}秒` : ""}`);

if (caseArg === "streak") {
  let state = baseState();
  let choices = firstChoices;
  let played = 0;
  let blocked = false;
  for (let i = 1; i <= runs; i++) {
    const name: CaseName = i % 2 === 1 ? "normal" : "heavy";
    const report = await playTurn(turnInput(name, state, choices, i));
    printReport(`連続 ${i}ターン目（${name}）`, report);
    if (!report.ok) {
      // 最初の429（または失敗）で終了し、やり直さない
      blocked = budgetBlocked(report);
      break;
    }
    played++;
    state = report.result.state;
    choices = report.result.choices;
  }
  console.log(`\n続けて遊べたターン数：${played}`);
  printBudget();
  process.exit(blocked ? 1 : 0);
}

let ok = 0;
// 出来事の確認ケースは、ターンの完走とは別に目的の出来事が採用された回数を数える。
let adopted = 0;
const adoptionLabel = caseArg === "reaction" ? "反応の採用" : caseArg === "premise" ? "能力の出来事の採用" : null;
for (let i = 1; i <= runs; i++) {
  if (i > 1 && gapSeconds > 0) await sleep(gapSeconds);
  const input = turnInput(caseArg, baseState(), firstChoices, i);
  const report = await playTurn(input);
  printReport(`試行 ${i}/${runs}`, report, adoptionLabel ? input.state : undefined);
  if (report.ok) {
    ok++;
    if (caseArg === "reaction" && reactionAdopted(input.state, report.result)) adopted++;
    if (caseArg === "premise" && adoptedEvent(input.state, report.result)?.category === "world_change") adopted++;
    continue;
  }
  if (budgetBlocked(report)) break;
  if (report.code !== "AI_BUSY") continue;
  if (caseArg === "premise") break;
  if (report.retryAfter === null) {
    console.log("→ 待つ秒数が分からない429のため、やり直さずに終了します");
    break;
  }
  console.log(`→ ${report.retryAfter}秒待って、同じターンを1回だけやり直します（上の失敗はそのまま記録）`);
  await sleep(report.retryAfter);
  // 乱数の種も戻し、やり直しの分は別に予算を確保する。
  const retryInput = turnInput(caseArg, baseState(), firstChoices, i);
  const retry = await playTurn(retryInput);
  printReport(`試行 ${i}/${runs}（やり直し）`, retry, adoptionLabel ? retryInput.state : undefined);
  if (budgetBlocked(retry)) break;
}
console.log(`\n成功 ${ok}/${runs}（やり直しの成功は数えない）`);
if (adoptionLabel) console.log(`${adoptionLabel} ${adopted}/${runs}`);
printBudget();
process.exit(ok === runs && (!adoptionLabel || adopted === runs) ? 0 : 1);
