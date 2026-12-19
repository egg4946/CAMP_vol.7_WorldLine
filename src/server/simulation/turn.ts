/**
 * 1ターンの組み立て（設計書 5章・6.6・6.7）。
 * 行動 → 結果の抽選 → 出来事の日まで時間 → 世界の出来事（ときどき）→（決断が要らなければ）残りの時間 → 描写 → 顔ぶれの変化 → 次の選択肢。
 * 何が起きたかはプログラムが決め、AIは読み替え・出来事を書く・描写・選択肢だけを担う。
 */
import "server-only";
import type { z } from "zod";
import type { AdvanceRequest, TurnStreamEvent } from "@/contracts/schemas";
import { applyAction, resolveAction, validateIntent } from "@/lib/engine/action";
import { appendEvent, applyEffects, clampScore } from "@/lib/engine/apply";
import { applyCastChanges, leavableCharacterIds } from "@/lib/engine/cast";
import { abilityChoiceRule, isPremiseDue, markAbilityActivated, markPremiseSeen, PREMISE_MASTERY_GAIN, startAbilityRecordIfKnown } from "@/lib/engine/premise";
import type { ActionIntent, ActionInterpretation, Choice, EventCandidate, OutcomeLevel, TimeSkip, UserPersona, WorldState } from "@/lib/engine/schema";
import { selectEvent, type Rng } from "@/lib/engine/scoring";
import { tidyChoiceLabels, tidyEventCandidates, tidyGoals } from "@/lib/engine/tidy";
import { addDays, advanceTime, skipDays } from "@/lib/engine/time";
import { referencedCharacterIds, validateCandidate } from "@/lib/engine/validate";
import { chooseWorldEventSeed, pickCandidatesDay, pinCandidatesToSeed, shouldTriggerWorldEvent } from "@/lib/engine/world-events";
import type { ChoiceTakenValue, WorldLineAi } from "@/server/ai/port";

/** 途中経過（APIのストリームと同じ形。そのまま送って契約の検証を通る） */
export type TurnProgress = Extract<z.infer<typeof TurnStreamEvent>, { type: "action_resolved" | "event_selected" | "narrative_delta" }>;

export type TurnInput = {
  ai: WorldLineAi;
  /** 現実のユーザー。ゲーム内の出来事で書き換えない */
  persona: UserPersona;
  /** 進める元のターンの状態（内部の WorldState） */
  state: WorldState;
  action: z.infer<typeof AdvanceRequest>["action"];
  /** 進める元のターンの選択肢（サーバーに保存してある、intent つきのもの） */
  choices: Choice[];
  timeSkip: TimeSkip;
  rng: Rng;
  /** 進める元のターンの本文（描写で、場所と状況をその続きから始めるため） */
  previousNarrative?: string;
  /** 確認用：世界の出来事を必ず起こす／起こさない。既定は "auto"（プログラムが抽選する） */
  worldEvent?: "auto" | "always" | "never";
  signal?: AbortSignal;
};

/** 確定した結果（APIはこれを保存してから done を送る） */
export type TurnResult = {
  state: WorldState;
  narrative: string;
  /** 次の選択肢（intent つき。保存して、次のターンで choiceId から引く） */
  choices: Choice[];
  choiceTaken: ChoiceTakenValue;
  /** 世界の出来事があればそのタイトル、なければ行動の要約（WorldNodeSummary.eventTitle） */
  eventTitle: string;
  outcome: OutcomeLevel;
  /** 実際に経過した日数（決断が必要な出来事で止まったら、出来事の日まで） */
  elapsedDays: number;
};

/** 行動の形が今の状態で使えなければ、相手・事実なしの「その他」にする（自由入力は落とさない。設計書 6.11） */
function usableIntent(intent: ActionIntent, state: WorldState): ActionIntent {
  return validateIntent(intent, state).length === 0 ? intent : { ...intent, kind: "other", targetCharacterId: null, factId: null };
}

/**
 * 1ターンを進める。途中経過を順に返し、最後に確定した結果を返す。
 * API実装は `for await` ではなく `next()` で最後まで読み、`TurnResult` を保存してから `done` を送る。
 * AIのエラー（AiError）はそのまま投げる（ターン全体を失敗にし、何も保存しない）。
 * 選択肢が見つからないことは、ストリームを始める前にAPIが確かめておく（ここでは INTERNAL_ERROR 扱いの例外）。
 */
export async function* runTurn(input: TurnInput): AsyncGenerator<TurnProgress, TurnResult> {
  const { ai, persona, state: start, rng, signal } = input;
  const nextTurn = start.turn + 1;
  const interpret = async (text: string): Promise<ActionInterpretation> => {
    const result = await ai.interpretAction({ persona, state: start, text, signal });
    return { intent: usableIntent(result.intent, start), feasible: result.feasible };
  };

  // 1. 行動の形
  let intent: ActionIntent;
  let feasible: boolean | undefined;
  let choiceTaken: ChoiceTakenValue;
  if (input.action.type === "choice") {
    const { choiceId } = input.action;
    const choice = input.choices.find((c) => c.id === choiceId);
    if (!choice) throw new Error("選択肢が見つかりません");
    choiceTaken = { type: "choice", choiceId: choice.id, label: choice.label };
    // 選択肢の行動の形は、進める元のターンの状態で検証する。使えなければ、選択肢の文を読み替え直す（設計書 6.4）。
    // 選択肢から選んだ行動は、読み替え直しても常に抽選で決める（feasible は使わない。設計書 6.4.1）
    intent = validateIntent(choice.intent, start).length === 0 ? choice.intent : (await interpret(choice.label)).intent;
  } else {
    choiceTaken = { type: "free_text", text: input.action.text };
    ({ intent, feasible } = await interpret(input.action.text));
  }

  // 2. 前のターンの保留中の決断は、このターンの行動で応じたものとして消す
  const respondedDecision = start.pendingDecision;
  let state: WorldState = { ...structuredClone(start), pendingDecision: null };

  // 3. 行動の結果
  const outcome = resolveAction(intent, state, rng, feasible === undefined ? {} : { feasible });
  // 世界のルールに反した行動は抽選していない。能力も発動しないので、描写と世界の出来事に区別を渡す（設計書 2026-12-19 試遊の修正 2）
  const ruleViolation = feasible === false;
  const applied = applyAction(state, intent, outcome, start.currentDate, {
    causeEventIds: respondedDecision ? [respondedDecision.eventId] : [],
    ruleViolation,
  });
  const activated = intent.kind === "use_ability" && !ruleViolation;
  state = activated
    ? markAbilityActivated(markPremiseSeen(applied.state, nextTurn), start.currentDate)
    : applied.state;
  yield { type: "action_resolved", action: { summary: intent.summary, level: outcome.level } };

  // 4〜6. 時間の経過と、世界の出来事（日付の順）
  const days = skipDays(input.timeSkip);
  let elapsedDays = days;
  let worldEvent: EventCandidate | null = null;
  let worldEventScene: { at: string; withoutProtagonist: boolean } | null = null;
  /** 採用した世界の出来事のタネの人物（決断が残るとき、出来事が人物IDを省いても退場させないため） */
  let worldEventSeedIds: string[] = [];
  const mode = input.worldEvent ?? "auto";
  const premiseDue = !activated && isPremiseDue(start);
  const trigger =
    mode === "always" ||
    (mode === "auto" && (premiseDue || shouldTriggerWorldEvent(state, { days, actionLevel: outcome.level, actionKind: intent.kind, actionApproach: intent.approach }, rng)));

  if (trigger) {
    // 丸2ターン能力が物語に出ていなければ、行動への反応よりも世界改変起因のタネを優先する
    const seed = chooseWorldEventSeed(state, persona, applied.eventId, rng, intent, premiseDue ? { category: "world_change" } : undefined);
    const day = pickCandidatesDay(seed, days, rng, start.currentDate);
    const at = addDays(start.currentDate, day);
    const atEvent: WorldState = { ...advanceTime(state, day), currentDate: at };
    const output = await ai.proposeEvents({
      persona,
      state: atEvent,
      seed,
      at,
      action: {
        intent,
        level: outcome.level,
        eventId: applied.eventId,
        // 反応のタネで選択肢を選んだときだけ、何をしたかの具体的な中身としてラベルを添える（成否は level が正。設計書 2026-12-17 B-2）
        choiceLabel: seed.reactsToAction && choiceTaken.type === "choice" ? choiceTaken.label : null,
        ruleViolation,
      },
      signal,
    });
    // 新しいIDの衝突と集合の重複は、検証の前にプログラムで整える（設計書 2026-12-15 AI出力の整形）
    // 反応の原因・主人公のいない場面の事実は、AIの出力に任せずプログラムで固定する（設計書 2026-12-17 B-1）
    const candidates = pinCandidatesToSeed(tidyEventCandidates(atEvent, output.candidates, nextTurn), seed, applied.eventId);
    const valid = candidates.filter((c) => validateCandidate(atEvent, persona, c, { seed }).length === 0);
    const picked = selectEvent(valid, atEvent, persona, { rng });
    if (!picked) {
      // 候補がすべて検証で落ちた：世界の出来事なしで進める（作り直さない。設計書 6.7）
      state = advanceTime(state, days);
    } else {
      worldEvent = picked.candidate;
      worldEventScene = { at, withoutProtagonist: seed.withoutProtagonist };
      worldEventSeedIds = seed.characterIds;
      state = appendEvent(applyEffects(atEvent, worldEvent.effects, worldEvent.id), {
        id: worldEvent.id,
        turn: nextTurn,
        at,
        title: worldEvent.title,
        summary: worldEvent.description,
        category: worldEvent.category,
        causeEventIds: worldEvent.causeEventIds,
        outcome: null,
      });
      if (worldEvent.category === "world_change") {
        const stats = state.protagonist.stats;
        stats.mastery = clampScore(stats.mastery + PREMISE_MASTERY_GAIN);
        // 物語に出たことだけ記録し、主人公が実際に発動した日時は変えない
        state = markPremiseSeen(state, nextTurn);
      }
      yield { type: "event_selected", event: { id: worldEvent.id, title: worldEvent.title, category: worldEvent.category } };
      if (worldEvent.requiresPlayerDecision && worldEvent.decisionQuestion?.trim()) {
        // 決断が必要なら、そこで時間を止める
        state.pendingDecision = { eventId: worldEvent.id, question: worldEvent.decisionQuestion.trim() };
        elapsedDays = day;
      } else {
        state = advanceTime(state, days - day);
      }
    }
  } else {
    state = advanceTime(state, days);
  }

  // 7. ターンを進め、日付を「開始日＋経過日数」にする
  state.turn = nextTurn;
  state.currentDate = addDays(start.currentDate, elapsedDays);
  state = startAbilityRecordIfKnown(start, state, activated);

  // 8. 描写
  let narrative = "";
  for await (const text of ai.narrateTurn({
    persona,
    before: start,
    after: state,
    action: { intent, outcome, ruleViolation },
    worldEvent,
    worldEventScene,
    elapsedDays,
    choiceTaken,
    respondedDecision,
    previousNarrative: input.previousNarrative,
    signal,
  })) {
    if (!text) continue;
    narrative += text;
    yield { type: "narrative_delta", text };
  }

  // 主人公のいない場面の出来事は「主人公は知らない」と渡し、それを前提にした人物の加入・選択肢を作らせない（設計書 2026-12-17 A-3・A-4）
  const unknownToProtagonist =
    worldEvent && worldEventScene?.withoutProtagonist ? { title: worldEvent.title, summary: worldEvent.description } : null;

  // 9. 顔ぶれの変化（主人公が会った新しい人・物語から去った人）。AIは引用つきで答えるだけで、照合と当てはめはプログラムが行う。
  // 保留中の決断を生んだ出来事の関係者（出来事が参照した人と、その出来事のタネの人物）は退場させない（次のターンの決断が壊れるため）。
  // 失敗（429・タイムアウト・中断）は「変化なし」にせず、ほかの呼び出しと同じくターンを失敗にする（設計書 2026-12-20 登場人物の顔ぶれの変化）
  const protectedIds = state.pendingDecision && worldEvent ? [...new Set([...referencedCharacterIds(worldEvent), ...worldEventSeedIds])] : [];
  const castChanges = await ai.detectCastChanges({
    state,
    narrative,
    worldEvent: worldEvent ? { title: worldEvent.title, summary: worldEvent.description } : null,
    unknownToProtagonist,
    leavableIds: leavableCharacterIds(state, protectedIds),
    signal,
  });
  state = applyCastChanges(state, castChanges, {
    narrative,
    worldEventText: worldEvent ? `${worldEvent.title}\n${worldEvent.description}` : null,
    turn: state.turn,
    protectedIds,
  });

  // 10. 次の選択肢（保留中の決断があれば、それに答えるもの）。顔ぶれを当てはめた後の状態で作る（加わった人を相手にできる）
  // 文言の末尾の「（talk）」などは、プログラムで取り除く
  // 前のターンの選択肢（選ばれなかったものも）を渡して、同じ案の繰り返しを避ける。
  // 能力の選択肢の決まり（use_ability の必須・任意・禁止）はプログラムが決める。目標は選択肢と一緒に更新し、0件なら前のまま（設計書 2026-12-19 試遊2回目 4・7）
  const previousChoiceLabels = input.choices.slice(0, 4).map((c) => c.label);
  const proposed = await ai.proposeChoices({ persona, state, narrative, previousChoiceLabels, unknownToProtagonist, abilityRule: abilityChoiceRule(state), signal });
  const choices = tidyChoiceLabels(proposed.choices);
  const goals = tidyGoals(proposed.goals);
  if (goals.length > 0) state = { ...state, protagonist: { ...state.protagonist, currentGoals: goals } };

  return {
    state,
    narrative,
    choices,
    choiceTaken,
    eventTitle: worldEvent?.title ?? intent.summary,
    outcome: outcome.level,
    elapsedDays,
  };
}
