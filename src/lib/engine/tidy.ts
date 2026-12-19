import { ACTION_EVENT_ID_PREFIX, type Choice, type EventCandidate, type WorldEffect, type WorldState } from "./schema";

/**
 * 世界の出来事の候補を、検証（validateCandidate）の前にプログラムで整える（設計書 2026-12-15 AI出力の整形）。
 *
 * - 新しく定義するIDだけを、衝突したときに付け替える：出来事のID（ev-t{turn}-{n}）、add_fact の事実ID（fact-t{turn}-{n}）、
 *   open_thread の伏線ID（th-t{turn}-{n}）。付け替え先を決める前に、衝突していない元のIDを予約する（後ろの有効なIDを奪わない）
 * - 既存のIDを指す参照（reveal_fact・resolve_thread・causeEventIds・requiredKnowledge など）は書き換えない。
 *   今の生成スキーマでは、同じ候補の中で新しい事実・伏線を参照する欄が無いので、定義側だけを付け替えても参照は壊れない
 * - 集合として扱う欄の重複を除く。change_bond の characterIds（別々の2人）は触らない
 *
 * turn は、その出来事が属するターン番号。入力は変更しない（変える配列・オブジェクトだけを新しく作る）。
 */
export function tidyEventCandidates(state: WorldState, candidates: readonly EventCandidate[], turn: number): EventCandidate[] {
  const history = new Set(state.eventHistory.map((e) => e.id));
  const ids = renumber(
    candidates.map((c) => c.id),
    (id) => id.startsWith(ACTION_EVENT_ID_PREFIX) || history.has(id),
    history,
    `ev-t${turn}-`,
  );
  // 事実・伏線の付け替え先は、呼び出し全体で重ならないようにする
  const assignedFacts = new Set<string>();
  const assignedThreads = new Set<string>();
  const existingFacts = new Set(state.facts.map((f) => f.id));
  const existingThreads = new Set(state.threads.map((t) => t.id));

  return candidates.map((c, i) => {
    const effects = tidyEffects(c.effects, {
      facts: { existing: existingFacts, assigned: assignedFacts, prefix: `fact-t${turn}-` },
      threads: { existing: existingThreads, assigned: assignedThreads, prefix: `th-t${turn}-` },
    });
    return {
      ...c,
      id: ids[i],
      causeEventIds: unique(c.causeEventIds),
      relatedPersonaFactIds: unique(c.relatedPersonaFactIds),
      involvedCharacterIds: unique(c.involvedCharacterIds),
      effects,
    };
  });
}

type IdSpace = { existing: ReadonlySet<string>; assigned: Set<string>; prefix: string };

/** 1つの候補の効果：新しい事実・伏線のIDの付け替え（予約の範囲はこの候補の中だけ）と、人物の集合の重複除去 */
function tidyEffects(effects: readonly WorldEffect[], spaces: { facts: IdSpace; threads: IdSpace }): WorldEffect[] {
  const factIds = renumberIn(
    effects.flatMap((e) => (e.type === "add_fact" ? [e.fact.id] : [])),
    spaces.facts,
  );
  const threadIds = renumberIn(
    effects.flatMap((e) => (e.type === "open_thread" ? [e.thread.id] : [])),
    spaces.threads,
  );
  let f = 0;
  let t = 0;
  return effects.map((e) => {
    switch (e.type) {
      case "add_fact": {
        const id = factIds[f++];
        return { ...e, fact: id === e.fact.id ? e.fact : { ...e.fact, id }, characterIds: unique(e.characterIds) };
      }
      case "open_thread": {
        const id = threadIds[t++];
        return id === e.thread.id ? e : { ...e, thread: { ...e.thread, id } };
      }
      case "reveal_fact":
        return { ...e, characterIds: unique(e.characterIds) };
      default:
        return e;
    }
  });
}

function renumberIn(ids: readonly string[], space: IdSpace): string[] {
  const out = renumber(ids, (id) => space.existing.has(id), new Set([...space.existing, ...space.assigned]), space.prefix);
  ids.forEach((id, i) => {
    if (out[i] !== id) space.assigned.add(out[i]);
  });
  return out;
}

/**
 * ids のうち、衝突するもの（collides が true、またはそれより前に同じIDがある）だけを prefix{n} に付け替える。
 * 先に衝突していない元のIDを予約してから、taken・予約済み・付けたIDに当たらない最初の番号を選ぶ。
 */
function renumber(ids: readonly string[], collides: (id: string) => boolean, taken: ReadonlySet<string>, prefix: string): string[] {
  const kept = new Set<string>();
  const keep = ids.map((id) => {
    if (collides(id) || kept.has(id)) return false;
    kept.add(id);
    return true;
  });
  const used = new Set([...taken, ...kept]);
  let n = 1;
  return ids.map((id, i) => {
    if (keep[i]) return id;
    while (used.has(`${prefix}${n}`)) n++;
    const next = `${prefix}${n}`;
    used.add(next);
    return next;
  });
}

/**
 * 選択肢の文言の末尾にある、その選択肢の行動の種類のタグ（「（talk）」「(rest)」など）を取り除く。
 * 種類と違うタグ・末尾でないタグは残す。取り除くと空になる、またはほかの選択肢の文言（取り除いた後・元のどちらでも）と
 * 重なるものは、重なった全部を元の文言に戻す（並び順に依存させない）。入力は変更しない。
 */
export function tidyChoiceLabels(choices: readonly Choice[]): Choice[] {
  const stripped = choices.map((c) => stripKindTag(c.label, c.intent.kind));
  return choices.map((c, i) => {
    const label = stripped[i];
    if (label === c.label) return c;
    const clashes = label === "" || choices.some((other, j) => j !== i && (stripped[j] === label || other.label === label));
    return clashes ? c : { ...c, label };
  });
}

/** AIが返した目標を整える：前後の空白を除き、空の項目・重複を捨て、先頭3件にする（設計書 2026-12-19 試遊2回目 7） */
export function tidyGoals(goals: readonly string[]): string[] {
  return unique(goals.map((g) => g.trim()).filter((g) => g !== "")).slice(0, 3);
}

/** 行動の種類は英小文字と _ だけなので、そのまま正規表現に入れてよい */
function stripKindTag(label: string, kind: string): string {
  return label.replace(new RegExp(`\\s*[（(]\\s*${kind}\\s*[）)]\\s*$`, "i"), "").trim();
}

/** 最初に出た順を保って重複を除く */
function unique<T>(items: readonly T[]): T[] {
  return [...new Set(items)];
}

/**
 * 段落の区切り：空行（LF と CRLF。空白だけの行や、続く空行もまとめて1つの区切り）。
 * 保存の前の整形（collapseRepeatedParagraphs）と、画面の段落分け（splitParagraphs）で同じものを使う。
 * 段落の頭の字下げ（全角の空白）は区切りに含めず、段落の側に残す。
 */
const PARAGRAPH_BREAK = /\r?\n(?:[ \t\u3000]*\r?\n)+/;

/** 本文を段落に分ける（空の段落は除く。段落の中の改行と頭の字下げはそのまま） */
export function splitParagraphs(text: string): string[] {
  return text.split(PARAGRAPH_BREAK).filter((p) => p.trim() !== "");
}

/**
 * 完全に同じ段落（前後の空白は除いて比べる）が続いていれば、最初の1つだけを残す（設計書 2026-12-15 描写の質）。
 * 9Bが導入文の最後の段落を3回続けて出したため。離れた位置の繰り返しや、少しでも違う段落には触れない。
 * 重複が無ければ元の文字列のまま。取り除くときは、その段落と直前の区切りを一緒に取り除く
 * （取り除いた段落の後ろに付いていた空白や改行も消える。AIの導入文は前後を trim してから届くので、末尾の改行は元から無い）。
 */
export function collapseRepeatedParagraphs(text: string): string {
  // 偶数番目が段落、奇数番目がその前の区切り（split の括弧で区切りも残す）
  const parts = text.split(new RegExp(`(${PARAGRAPH_BREAK.source})`));
  const kept = [parts[0]];
  let previous = parts[0].trim();
  for (let i = 2; i < parts.length; i += 2) {
    const paragraph = parts[i].trim();
    if (paragraph !== "" && paragraph === previous) continue;
    kept.push(parts[i - 1], parts[i]);
    if (paragraph !== "") previous = paragraph;
  }
  return kept.join("");
}
