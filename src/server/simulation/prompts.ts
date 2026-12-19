/**
 * LLMに渡すプロンプト（設計書 5章・6.4〜6.8）。
 * どれも状態は字下げなしのJSON（空白や改行もトークンを使うため）で、その呼び出しに必要な人物・事実・伏線だけを入れる。
 * システム部分は状態によらず同じにする（キャッシュに乗せるため）。
 * 本人が否定した人物像（status: "rejected"）は、どのプロンプトにも入れない。
 */
import { RELATION_LABELS } from "@/lib/engine/relations";
import { charactersFromPeople } from "@/lib/engine/relations";
import type { Character, EventRecord, OutcomeLevel, Stat, UserPersona, WorldRule, WorldState } from "@/lib/engine/schema";
import { describeElapsed } from "@/lib/engine/time";
import { splitParagraphs } from "@/lib/engine/tidy";
import { referencedCharacterIds } from "@/lib/engine/validate";
import { describeGameTime } from "@/lib/pixel/game-date";
import type { Prompt } from "@/server/ai/gateway";
import type { DetectCastChangesInput, NarrateTurnInput, ProposeChoicesInput, ProposeEventsInput } from "@/server/ai/port";

/** 直近何件のイベントをプロンプトに含めるか */
const RECENT_EVENTS = 4;
/** 描写に、これまでの出来事を何件含めるか */
const NARRATION_RECENT_EVENTS = 3;
/** 人物の記憶・関係の最近の変化を何件まで含めるか（プレイ中に増え続けるため） */
const RECENT_NOTES = 3;
/** 描写に渡す、行動にも出来事にも関わらない身近な人の数 */
const NEARBY_PEOPLE = 2;
/** 選択肢に渡す、主人公の最近の行動の数 */
const RECENT_ACTIONS = 3;
/** 描写に渡す、前のターンの本文の終わりの最大の字数 */
const PREVIOUS_SCENE_CHARS = 300;

const LEVEL_LABELS: Record<OutcomeLevel, string> = { success: "成功", partial: "一部成功", failure: "失敗" };

/** 人物像のうち、物語に使ってよいもの（否定されたものは除く） */
function personaForPrompt(persona: UserPersona) {
  return {
    occupation: persona.occupation,
    interests: persona.interests,
    values: persona.values,
    dailyLife: persona.dailyLife,
    personaFacts: persona.facts
      .filter((f) => f.status !== "rejected")
      .map(({ id, category, content, status }) => ({ id, category, content, status })),
  };
}

/** 人物の見た目の情報だけ（目的・記憶・知っている事実は入れない） */
function publicCharacter(c: Character) {
  return { id: c.id, name: c.name, role: c.role, relationship: c.relationship.description, trust: c.trust };
}

function knownFacts(state: WorldState) {
  return state.facts.filter((f) => f.knownByProtagonist).map(({ id, content }) => ({ id, content }));
}

const ACTION_KINDS = `行動の種類（kind）：talk（話す）/ reveal（打ち明ける）/ help（助ける）/ confront（対立する）/ use_ability（能力を使う）/ work（学ぶ・働く）/ rest（休む）/ other（その他）
やり方（approach）：careful（慎重に）/ normal（ふつう）/ bold（大胆に）`;

/** 人物の役目を守らせる指示（描写と世界の出来事で同じ。設計書 2026-12-19 試遊の修正 12） */
const ROLE_RULE = "人物は role の立場・仕事のまま話し、動く（ほかの職場・役目の用事を持ち出さない）";

/** 曜日に合わせる指示（描写と導入文で同じ。設計書 2026-12-19 試遊の修正 10） */
const WEEKDAY_RULE = "日付の曜日に合わせる。土日に授業・通常の仕事がある前提にしない（祝日は考えない）";

/** 能力を使う選択肢を具体的にする指示（ターン後の選択肢。最初の選択肢では use_ability を出さない。設計書 2026-12-19 試遊の修正 4・試遊2回目 4） */
const ABILITY_CHOICE_RULE = "use_ability の選択肢は、何に・どう使うかを label に具体的に書く。能力が言葉・文・投稿などで働くなら、その文面を「」で入れる";

// ───────── 自由入力の読み替え（interpretAction） ─────────

const INTERPRET_SYSTEM = `あなたは「WorldLine」の行動の読み替え係。プレイヤーが自由に書いた行動（text）を「行動の形」にする。
${ACTION_KINDS}
- targetCharacterId：characters の中の相手のID。いなければ null（kind は other でよい）
- factId：打ち明けるなどの対象の事実（knownFacts のID）。無ければ null
- reveal は相手と、knownFacts の事実の ID の両方が必須。どちらかが無いなら reveal にしない（talk・other など）
- summary：ひとことの要約（日本語）
- feasible は世界のルールに反するかだけで決め、成功しそうかは考えない（rules に反するときだけ false）
- 回数・頻度のルールは currentDate と abilityLastActivatedAt で判断する。不明なら回数の制限では false にしない。null は発動を記録していない（回数の制限で拒まない）`;

export function buildInterpretActionPrompt(state: WorldState, text: string): Prompt {
  const day = describeGameTime(state.currentDate);
  const user = JSON.stringify({
    premise: state.premise,
    rules: state.rules.map((r) => r.description),
    currentDate: day === null ? state.currentDate : `${state.currentDate} ${day}`,
    abilityLastActivatedAt: state.abilityLastActivatedAt === undefined ? "不明" : state.abilityLastActivatedAt,
    protagonist: { occupation: state.protagonist.occupation, abilities: state.protagonist.abilities },
    characters: state.characters.map(({ id, name, role }) => ({ id, name, role })),
    knownFacts: knownFacts(state),
    text,
  });
  return { system: INTERPRET_SYSTEM, user: `# 世界と行動\n${user}\n\n行動の形をJSONで出力してください。` };
}

// ───────── 世界の出来事（proposeEvents） ─────────

const WORLD_EVENT_SYSTEM = `あなたは「WorldLine」の世界シミュレーター。現実のユーザーが主人公の、非現実的な出来事が起きた世界で、プログラムが決めたタネ（seed）に沿った出来事を1件書く。
- カテゴリは seed.category、人物は characters（タネの人物）だけ。seed.thread があれば、それを進めるか解決する
- カテゴリの意味：protagonist＝主人公自身に起きること／world_change＝premise が働く、またはその余波が周りや生活に出ること（premise は主人公に起きた非現実的な出来事・能力）／relationship＝人と人の関係の変化／society＝学校・職場・街・ニュースなど社会の動き／daily＝日常の小さな出来事／accident＝思いがけない事故や偶然／past_effect＝過去の出来事や選択が今になって効いてくること
- premise 以外の不思議な現象は、どのカテゴリでも起こさない（時間が戻る・物が勝手に動く・水が逆に流れる など。現実に起こりうることか、premise の働きだけ）
- world_change でも主人公の能力を新たに発動させない（発動は主人公の行動だけ）。premise の働きが周りや生活に出る場面か、これまでの能力の余波を描く
- recentEvents と同じ物・同じ話題を繰り返さない（seed.thread を進めるときを除く）
- seed.withoutProtagonist が true なら、主人公のいない登場人物どうしの場面にする（主人公はまだ知らない）
- thisTurnAction（主人公の行動と結果）を受けてよい。原因にした出来事のIDは causeEventIds に書く
- seed.reactsToAction が true なら、thisTurnAction のあと（currentDate の時点）に、人や世界がどう気づき・反応したかを書く（目撃・噂・疑い・ニュース など）。行動の場面そのものは書き直さない。成否（level）と矛盾させない。characters が空なら、架空の目撃者を作らず、その行動から自然に残る痕跡（物の位置・記録・ニュース など）で描く。thisTurnAction.choiceLabel があれば、それが主人公のしようとした具体的な行動（成否は level が正。label のとおりに成し遂げたことにしない）
- seed.reactsToAction が true で thisTurnAction.kind が use_ability のとき：ruleViolation が false なら、level が partial・failure でも能力は働いた（思わぬ形・代償・副作用で働いた）前提で反応を書く。ruleViolation が true なら、能力は発動していない前提で書く
- seed.reactsToAction が false なら、このターンの行動への反応は書かない（目撃・噂・疑いにしない。タネのカテゴリと伏線を進める）
- 結末や最終的な成否を決めず、次の一歩として自然に起こることだけ。世界の法則（rules）を守る
- ${ROLE_RULE}
- 人物は自分の目的（goals）と知っている事実（knownFactIds）で動く。知らない事実を前提にするなら requiredKnowledge に書く
- 人物像（personaFacts）が関係するなら relatedPersonaFactIds にIDを書く
- 主人公の重要な決断は決めない。必要なら requiresPlayerDecision=true と decisionQuestion（ひとことの問い）。不要なら false と null
- effects は許可された種類だけ。数値の変化は -15〜15。新しい事実・伏線のIDは英数字で一意（action- で始めない）
- タイトルと要約は、その場面で描写される内容だけを書き、まだ明かさない秘密は add_fact と open_thread にだけ書く（プレイヤーに見せる文。今後の予定も書かない）
- 日本語`;

export function buildWorldEventPrompt(input: Omit<ProposeEventsInput, "signal">): Prompt {
  const { state, persona, seed, at, action } = input;
  const seedIds = new Set(seed.characterIds);
  const characters = state.characters.filter((c) => seedIds.has(c.id));
  const thread = seed.threadId === null ? null : state.threads.find((t) => t.id === seed.threadId);
  const user = JSON.stringify({
    premise: state.premise,
    currentDate: at,
    rules: state.rules.map((r) => r.description),
    protagonist: state.protagonist,
    persona: personaForPrompt(persona),
    seed: {
      category: seed.category,
      withoutProtagonist: seed.withoutProtagonist,
      thread: thread ? { id: thread.id, description: thread.description } : null,
      causeEventIds: seed.causeEventIds,
      reactsToAction: seed.reactsToAction ?? false,
    },
    characters: characters.map((c) => ({
      ...c,
      memories: c.memories.slice(-RECENT_NOTES),
      relationship: { description: c.relationship.description, recentChanges: c.relationship.recentChanges.slice(-RECENT_NOTES) },
      relation: relationLabel(c, persona),
    })),
    bonds: state.bonds.filter((b) => seedIds.has(b.characterIds[0]) && seedIds.has(b.characterIds[1])),
    facts: state.facts,
    thisTurnAction: {
      eventId: action.eventId,
      summary: action.intent.summary,
      choiceLabel: action.choiceLabel ?? null,
      kind: action.intent.kind,
      approach: action.intent.approach,
      level: action.level,
      ruleViolation: action.ruleViolation ?? false,
    },
    recentEvents: state.eventHistory.slice(-RECENT_EVENTS).map(({ id, title, summary }) => ({ id, title, summary })),
  });
  return { system: WORLD_EVENT_SYSTEM, user: `# 現在の世界とタネ\n${user}\n\nタネに沿った出来事を1件、JSONで出力してください。` };
}

/** 身近な人から作った人物なら、主人公との関係の区分 */
function relationLabel(c: Character, persona: UserPersona): string | null {
  const person = persona.people.find((p) => p.id === c.registeredPersonId);
  return person ? RELATION_LABELS[person.relation] : null;
}

// ───────── 描写（narrateTurn） ─────────

const NARRATION_SYSTEM = `あなたは「WorldLine」の語り手。プログラムが確定した1ターンを、主人公を「あなた」とする二人称の物語の場面にする。報告書や要約にしない。
- 場面は確定した日時の順に描く：行動とその結果（time.action。action.level のとおり。書き換えない）→ 世界の出来事（worldEvent があれば worldEvent.time）→ 残りの時間 → このターンの終わり（time.end）
- previousScene は前のターンの終わりの場面（もう描いた）。行動の場面は、その場所・その場にいる人・その状況の続きから始める。行動に別の場所が要るなら、最初にそこへ移ったこと（どこから、どう移ったか）を1文で書いてから行動を描く。previousScene の文を繰り返さない。previousScene のうち、あなたがいない場面からは続けない。あなたが最後にいた場所から始める
- elapsed はこのターン全体の経過（出来事までの時間ではない）。elapsed の言葉のまま書き、日数や時間を計算し直さない。世界の出来事を、elapsed が過ぎたあとのことのように描かない
- 行動と世界の出来事の日時が違えば、別の場面として描き、間に時間がたったことが分かるようにする
- 季節や時間帯は、その場面の日時に合わせ、別の場面の日時を当てはめない。日付どうしで経過を計算しない
- ${WEEKDAY_RULE}
- 場所・音・手ざわり・表情など、具体的な場面で描く
- ${ROLE_RULE}
- 登場人物の台詞を「」で2回以上入れる（人物どうしのかけ合いでもよい）。話し方は role・relationship に合わせる。話し相手がいなければ、あなたの独り言でよい
- 主人公の行動に、その場の人がどう反応したか（驚く・笑う・怪しむ など）を描く
- nearbyPeople は、このターンの行動にも出来事にも関わらない身近な人。出すなら、その場の会話だけにする
- 新しい出来事や設定を足さない。台詞や締めでも、秘密を知る・約束する・後で通報する のような後に効く展開は、確定した出来事（action・worldEvent）に無い限り書かない
- action.targetIsCharacter が false で、行動に相手がいる（知らない人に話しかける など）なら、確定した行動の自然な結果として、その人に初めて会う場面は描いてよい（新しい出来事や設定を足さない、の例外）
- worldEvent.withoutProtagonist が true なら、主人公のいない場面として描く（主人公はまだ知らない）
- worldEvent.withoutProtagonist が true なら、そのあとの残りの時間とターンの終わりは、あなたのいる場所に戻して描く（最後の段落は、あなたがどこにいるか分かる、あなたのいる場面にする）
- action.kind が use_ability で action.ruleViolation が false のとき、level ごとに描く：success なら能力は思いどおりに働き、目的を果たす。partial なら能力は働くが一部だけ思いどおりで、目的を一部だけ果たす。failure なら能力は働くが、思わぬ形・代償・副作用で働き、目的は果たせない。partial・failure でも、能力が発動しなかった・使えなかった・送れなかったことにしない
- action.ruleViolation が true の行動は、世界のルール上できない。能力も発動せず、実行できなかったものとして描く
- recentEvents はこれまでに起きたこと（古い順）。もう一度起きたように描き直さない
- recentEvents の kind が action のものは主人公がした行動。levelLabel（成否）のとおりに扱い、失敗した行動を成し遂げたことにしない
- recentEvents の kind が world_event のものは、主人公が知っているか分からない。それを根拠に、主人公が思い出す・知っている描写にしない
- premise の出来事は導入ですでに描いた。それが起きた瞬間を描き直さない
- 能力は protagonist.abilities の呼び方のまま書く（言い換えない）。回数や条件の説明を付けて呼ばない（「1日1回だけ聞こえる力」のようにしない）
- 最後の段落（time.end）の場所は、その曜日・時間帯にあなたがいて自然な場所にする。深夜・早朝は原則自宅。日をまたいだら、前の場面の場所にとどまり続けない
- protagonistCues（あなたの様子）・attitudeCues（人のあなたへの態度）は、このターン全体（行動・時間の経過・出来事）で変わったことの手がかり。すべてを行動の結果として語らない。言葉をそのまま写さず、表情・体調・しぐさ・周りの反応として場面に描く。数値やその増減は本文に書かない
- 地の文は常体（だ・である）。主人公を指すときは必ず「あなた」（「私」「僕」にしない）。台詞の中の一人称や敬語は自由
- 350〜500字（500字を超えない）。最後は登場人物のひとことか、気になる小さな引っかかりで終える。「次に何をすべきか考える」のような締めや選択肢は書かない
- 日本語の地の文と台詞だけ（見出し・箇条書き・JSONなし）`;

// 決断が無いターンにこの指示があると、AIが「見送ったことはない」と書いてしまうので、決断があるときだけ足す（キャッシュのため末尾に足す）
const NARRATION_DECISION_RULE = `
- respondedDecision は前のターンの決断の問い。行動がそれへの応答なら応答として、関係なければ「見送った」として描く`;

/**
 * 数値の変化を、場面で使える短い手がかりにする（数値の名前や「上がった・下がった」を渡すと、本文にそのまま書かれるため。2026-12-18 レビュー）
 */
const STAT_CUES: Record<Stat, { up: string; down: string }> = {
  stamina: { up: "体が軽く、よく動ける", down: "体が重く、疲れが残っている" },
  morale: { up: "気持ちが前向きになっている", down: "気分が沈みがち" },
  reputation: { up: "周りの人の見る目が少し好意的", down: "周りの人の視線が少し冷たい" },
  mastery: { up: "手つきが慣れてきた", down: "勘が鈍った感じがする" },
};
const ATTITUDE_CUES = { up: "あなたへの態度が少しやわらいだ", down: "あなたへの態度が少しよそよそしくなった" };

function cueOf(cues: { up: string; down: string }, change: number): string {
  return change > 0 ? cues.up : cues.down;
}

/** 描写に渡す履歴の1件。行動の記録（outcome あり）は成否つき、世界の出来事はタイトルと要約だけ（行動の記録のタイトルは要約と同じ） */
function narrationHistoryEntry(e: EventRecord) {
  return e.outcome === null
    ? { kind: "world_event" as const, title: e.title, summary: e.summary }
    : { kind: "action" as const, summary: e.summary, level: e.outcome, levelLabel: LEVEL_LABELS[e.outcome] };
}

/** 長すぎる最後の段落から残す、段落の頭（最初の文）の上限。場面の場所は段落の頭に書かれやすいため */
const SCENE_HEAD_CHARS = 100;
const SCENE_GAP = "……";

/** 段落の最初の文（「。」まで。先に改行があればその前まで）。SCENE_HEAD_CHARS 字まで */
function paragraphHead(paragraph: string): string {
  const end = paragraph.search(/[。\n]/);
  const head = end === -1 ? paragraph : paragraph.slice(0, paragraph[end] === "。" ? end + 1 : end);
  return head.slice(0, SCENE_HEAD_CHARS);
}

/**
 * 前のターンの本文の終わり（最後の段落から、合わせて PREVIOUS_SCENE_CHARS 字まで）。無ければ null。
 * 本文の全部は渡さない（トークンを使い、同じ文を書き直させやすいため）。
 * 段落は本文の表示・挿絵と同じ splitParagraphs（空行）で分ける。
 * 最後の段落だけで長すぎれば、場所の手がかりが落ちないよう、段落の最初の文と末尾を「……」でつなぐ
 */
function sceneEnding(narrative: string | undefined): string | null {
  const paragraphs = splitParagraphs(narrative ?? "")
    .map((p) => p.trim())
    .filter((p) => p !== "");
  const last = paragraphs.at(-1);
  if (last === undefined) return null;
  if (last.length > PREVIOUS_SCENE_CHARS) {
    const head = paragraphHead(last);
    return head + SCENE_GAP + last.slice(-(PREVIOUS_SCENE_CHARS - head.length - SCENE_GAP.length));
  }
  const picked = [last];
  let length = last.length;
  for (let i = paragraphs.length - 2; i >= 0; i--) {
    length += paragraphs[i].length + 2;
    if (length > PREVIOUS_SCENE_CHARS) break;
    picked.unshift(paragraphs[i]);
  }
  return picked.join("\n\n");
}

export function buildNarrationPrompt(input: Omit<NarrateTurnInput, "signal">): Prompt {
  const { persona, before, after, action, worldEvent, worldEventScene, elapsedDays, choiceTaken, respondedDecision, previousNarrative } = input;
  const involved = new Set<string>([
    ...(action.intent.targetCharacterId ? [action.intent.targetCharacterId] : []),
    // 出来事に関わる人は、involvedCharacterIds だけでなく効果の対象（信頼の変化など）も含める（候補の検証と同じ集め方）
    ...(worldEvent ? referencedCharacterIds(worldEvent) : []),
  ]);
  const beforeTrust = new Map(before.characters.map((c) => [c.id, c.trust]));
  // 打ち明けた事実は、打ち明けが成功した（エンジンが reveal_fact を適用した）ときだけ渡す。一部成功・失敗では相手に伝わっていない
  const revealedFactId = action.outcome.effects.some((e) => e.type === "reveal_fact" && e.factId === action.intent.factId) ? action.intent.factId : null;
  const revealed = revealedFactId ? after.facts.find((f) => f.id === revealedFactId && f.knownByProtagonist) : undefined;
  const user = JSON.stringify({
    premise: after.premise,
    rules: after.rules.map((r) => r.description),
    persona: personaForPrompt(persona),
    protagonist: { occupation: after.protagonist.occupation, abilities: after.protagonist.abilities, currentGoals: after.protagonist.currentGoals },
    characters: after.characters.filter((c) => involved.has(c.id)).map(publicCharacter),
    // 行動にも出来事にも関わらない身近な人（信頼の高い順に最大2人）。その場の会話だけに使わせる（設計書 2026-12-17 A-3）
    nearbyPeople: after.characters
      .filter((c) => c.registeredPersonId !== null && !involved.has(c.id))
      .sort((a, b) => b.trust - a.trust)
      .slice(0, NEARBY_PEOPLE)
      .map(publicCharacter),
    choiceTaken: choiceTaken.type === "choice" ? choiceTaken.label : choiceTaken.text,
    action: {
      summary: action.intent.summary,
      kind: action.intent.kind,
      approach: action.intent.approach,
      level: action.outcome.level,
      levelLabel: LEVEL_LABELS[action.outcome.level],
      ruleViolation: action.ruleViolation ?? false,
      // 行動の相手が登場人物か（false なら、相手がいても初めて会う人。設計書 2026-12-20 登場人物の顔ぶれの変化）
      targetIsCharacter: action.intent.targetCharacterId !== null,
      revealedFact: revealed?.content ?? null,
    },
    ...(respondedDecision ? { respondedDecision: { question: respondedDecision.question } } : {}),
    // 経過は実際に進んだ日数を言葉にして渡す（日数の数字や開始・終了の日時は渡さない。AIが換算を誤るため）
    elapsed: describeElapsed(elapsedDays),
    // 日時は言葉で、どの場面の日時かを分けて渡す（ISO の日時を渡すと、AIが日付どうしで経過を計算し直すため）。
    // 世界の出来事の日時は worldEvent.time（決断の無い出来事のあとも時間は進むので、ターンの終わりとは違う）
    time: { action: describeGameTime(before.currentDate), end: describeGameTime(after.currentDate) },
    // 前のターンの終わりの場面。状態に場所を持たないため、これが無いとAIが毎ターン場所を決め直す（2026-12-19 試遊）
    previousScene: sceneEnding(previousNarrative),
    // 数値の変化は、場面で使える短い手がかりだけ（数値の名前と増減の語は渡さない）。変化が0の項目は渡さない（渡すと「〜への影響はまだない」と書かれるため）
    protagonistCues: (Object.keys(after.protagonist.stats) as Stat[])
      .map((stat) => ({ stat, change: after.protagonist.stats[stat] - before.protagonist.stats[stat] }))
      .filter((c) => c.change !== 0)
      .map(({ stat, change }) => cueOf(STAT_CUES[stat], change)),
    attitudeCues: after.characters
      .filter((c) => involved.has(c.id))
      .map((c) => ({ name: c.name, change: c.trust - (beforeTrust.get(c.id) ?? c.trust) }))
      .filter((c) => c.change !== 0)
      .map(({ name, change }) => ({ name, cue: cueOf(ATTITUDE_CUES, change) })),
    // これまでの出来事は、ターン前の履歴の公開済みの文だけ（after には今回の行動・出来事が混ざる）。
    // 行動は成否つきで渡す（行動の記録の文は成否に関わらず行動の要約なので、成否が無いと失敗した行動も起きたことになる）
    recentEvents: before.eventHistory.slice(-NARRATION_RECENT_EVENTS).map(narrationHistoryEntry),
    // 世界の出来事は、プレイヤーに見せる文（タイトルと要約）だけを渡す（効果の中身は渡さない。設計書 11章）。
    // 主人公のいない場面かは、本文から推測させずにプログラムが決めた印を渡す
    worldEvent: worldEvent
      ? {
          title: worldEvent.title,
          summary: worldEvent.description,
          time: worldEventScene ? describeGameTime(worldEventScene.at) : null,
          withoutProtagonist: worldEventScene?.withoutProtagonist ?? false,
        }
      : null,
  });
  const system = respondedDecision ? NARRATION_SYSTEM + NARRATION_DECISION_RULE : NARRATION_SYSTEM;
  return { system, user: `# このターンに確定したこと\n${user}\n\n物語として描写してください。` };
}

// ───────── 選択肢（proposeChoices） ─────────

const CHOICES_SYSTEM = `あなたは「WorldLine」の選択肢の作り手。描写（narrative）のあと、主人公が次に取る行動の選択肢を4件作る。プレイヤーが思わず選びたくなる案にする。あわせて、描写のあとの主人公の目標（goals）を出す。
${ACTION_KINDS}
- pendingDecision があれば、すべての選択肢をその問いへの答えにする（4件とも。応じる・断る・別の形で応える など）。この規則を、下の役割より優先する（abilityRule の件数の決まりは守る）
- 4件の役割：1件目＝能力に関わる案（abilityRule に従う）／2件目＝目標を進める案（goals のどれかに近づく行動。goals が0件なら protagonist.currentGoals）／3件目＝自由な案（描写の最後の引っかかりに応える（主人公が知り得ることだけ）か、persona.interests を活かす）／4件目＝自由な案の「やらかし」（大胆・少し危ない・笑える行動。approach は bold）
- abilityRule（プログラムが決めた use_ability の決まり）：require＝ちょうど1件を use_ability にする／optional＝決断への答えとして能力を使う案を1件まで出してよい／forbid＝use_ability は出さない（今日はもう能力を使った・使えるか分からない）。決断待ちでなければ、1件目は能力の発動を伴わない、能力に関わる案（聞いた言葉の意味を考える・次にどう使うか確かめる など）／none＝能力の決まりなし（能力が無い世界線。1件目も自由な案）
- use_ability の案は、ルールに反しない使い方にする（rules を守る。相手を選べない能力なら相手を指定しない・回数の制限を超えない など）
- persona_aligned（人物像に沿う）と unexpected（普段しないが、ありえる）を両方混ぜる
- label は具体的に（誰に・どこで・何を）、25字以内を目安に。結果は書かない
- ${ABILITY_CHOICE_RULE}
- goals：描写のあとの主人公の目標を0〜3件、各40字以内。冒頭の謎・約束・やりかけのことなど、話の糸を残す。片付いた目標は外す。変わらなければ今の目標をそのまま出してよい
- goals に、unknownToProtagonist（主人公の知らないこと）を入れない
- recentActions（主人公の最近の行動）・previousChoiceLabels（前に出した選択肢）と同じ場所・同じ行動の案は、言い換えても出さない
- unknownToProtagonist は主人公のいない場面で起きたこと（主人公は知らない）。それを知っている前提の選択肢にしない
- 各選択肢に行動の形（intent）を付ける。相手は characters、事実は knownFacts のIDだけ（無ければ null）
- reveal は相手と、knownFacts の事実の ID の両方が必須。どちらかが無いなら reveal の選択肢にしない
- id は英数字で重複させない
- 日本語`;

export function buildChoicesPrompt(
  input: Pick<ProposeChoicesInput, "state" | "persona" | "narrative"> &
    Partial<Pick<ProposeChoicesInput, "previousChoiceLabels" | "unknownToProtagonist" | "abilityRule">>,
): Prompt {
  const { state, persona, narrative, previousChoiceLabels = [], unknownToProtagonist = null, abilityRule = "none" } = input;
  const user = JSON.stringify({
    premise: state.premise,
    rules: state.rules.map((r) => r.description),
    persona: personaForPrompt(persona),
    protagonist: {
      occupation: state.protagonist.occupation,
      abilities: state.protagonist.abilities,
      currentGoals: state.protagonist.currentGoals,
      stats: state.protagonist.stats,
    },
    characters: state.characters.map(({ id, name, role, trust }) => ({ id, name, role, trust })),
    knownFacts: knownFacts(state),
    pendingDecision: state.pendingDecision ? { question: state.pendingDecision.question } : null,
    abilityRule,
    // 同じ案の繰り返しを避けるため、主人公の最近の行動（要約だけ）と前のターンの選択肢を渡す（設計書 2026-12-17 A-4）
    recentActions: state.eventHistory
      .filter((e) => e.outcome !== null)
      .slice(-RECENT_ACTIONS)
      .map((e) => e.summary),
    previousChoiceLabels,
    unknownToProtagonist,
    narrative,
  });
  return { system: CHOICES_SYSTEM, user: `# 今の状況\n${user}\n\n次の行動の選択肢をJSONで出力してください。` };
}

// ───────── 顔ぶれの変化（detectCastChanges） ─────────

const CAST_CHANGE_SYSTEM = `あなたは「WorldLine」の登場人物の記録係。このターンの描写（narrative）を読み、登場人物の顔ぶれの変化を答える。何も無ければ joined も left も空にする。
- joined：characters にいない人のうち、このターンにあなた（主人公）が実際に会って、話した・やり取りした人だけ。最大2人
- 噂や話題に出ただけの人、名前だけ出た人、電話やSNSの向こうにいて会っていない人は joined に入れない
- unknownToProtagonist（主人公のいない場面）にだけ出た人は joined に入れない
- name は本文での呼び名そのまま。名前が無ければ本文での呼び方（例：隣の席の学生）。「相手」「その人」「彼」「彼女」のような代名詞は name にしない。characters にいる人を、別の呼び方で入れ直さない
- role・relationship・goals は、本文から無理なく言えることだけ。relationship は、どこで・どう知り合ったか
- relationship に、今朝・さっき・昨日 のような、その時点から数える時間の言葉を書かない（あとで読んでも正しい書き方にする）
- evidence は、その人とあなたが会っている本文の一節を、そのまま短く引用する（60字まで）。evidence には name の文字をそのまま含める（name の入らない台詞だけの引用にしない）
- left：leavableCharacters のうち、もう物語に戻らない退場（引っ越し・転校・転職・関係を断つ など）が narrative か worldEvent にはっきり書かれた人だけ
- 「帰っていった」「席を立った」のように、その場を離れただけの人は left に入れない
- left の evidence は、その人の退場が書かれた一節を、そのまま短く引用する（60字まで）。evidence にはその人の name の文字をそのまま含める
- left に入れた人は、同じターンの joined に入れない
- 日本語`;

/** 顔ぶれの変化の判定。退場の候補だけを渡す。引用の照合と当てはめはプログラム（applyCastChanges）が行う */
export function buildCastChangePrompt(input: Omit<DetectCastChangesInput, "signal">): Prompt {
  const { state, narrative, worldEvent, unknownToProtagonist, leavableIds } = input;
  const user = JSON.stringify({
    characters: state.characters.map(({ name, role }) => ({ name, role })),
    leavableCharacters: state.characters.filter((c) => leavableIds.includes(c.id)).map(({ id, name, role }) => ({ id, name, role })),
    worldEvent,
    unknownToProtagonist,
    narrative,
  });
  return { system: CAST_CHANGE_SYSTEM, user: `# このターン\n${user}\n\n顔ぶれの変化をJSONで出力してください。` };
}

// ───────── 人物像の推測（inferPersonaFacts） ─────────

const PERSONA_INFERENCE_SYSTEM = `あなたは「WorldLine」の人物像の推測係。現実のユーザーの基本プロフィールから、本人がまだ書いていない人物像の項目を推測する（「AIが理解したあなた」）。本人があとで確認・否定する。
- カテゴリ（category）：basic（基本情報）/ daily（日常生活）/ ability（能力・経験）/ value（価値観）/ relation（人間関係）/ tendency（行動傾向）
- 各項目は、プロフィールから無理なく言えることを、ひとこと（200文字以内）で書く。決めつけや、他人を特定できる内容は書かない
- known（すでにある項目）と doNotInfer（本人が否定した項目）と同じ内容や言い換えは出さない
- 最大6件。known が3件未満なら、3件ほどを目安に、職業・興味・大事にしていることから控えめな推測を出す
- 根拠が薄いとき・doNotInfer の言い換えしか思いつかないときは、無理に作らず0件でよい
- 日本語`;

/** 人物像の推測。否定した項目は「推測しないもの」（doNotInfer）としてだけ渡す。身近な人は渡さない（設計書 2026-12-05 5.2） */
export function buildPersonaInferencePrompt(persona: UserPersona): Prompt {
  const user = JSON.stringify({
    occupation: persona.occupation,
    interests: persona.interests,
    values: persona.values,
    dailyLife: persona.dailyLife,
    known: persona.facts.filter((f) => f.status !== "rejected").map(({ category, content }) => ({ category, content })),
    doNotInfer: persona.facts.filter((f) => f.status === "rejected").map((f) => f.content),
  });
  return { system: PERSONA_INFERENCE_SYSTEM, user: `# プロフィール\n${user}\n\n推測した項目をJSONで出力してください。` };
}

// ───────── 世界線の提案（proposeWorldSetup） ─────────

const WORLD_SETUP_SYSTEM = `あなたは「WorldLine」の世界線の設計係。現実のユーザーに起きる非現実的な出来事（premise）から、世界線の初期設定を提案する。
- title：世界線のタイトル（50文字以内）
- rules：premise の具体的な限界・代償・条件を1〜6件（回数・時間・範囲・誰が知っているか など）。物語の途中で変えられないので、遊びの幅を残す
- questions：premise が起きたとき、本人がどう動くかを聞く質問を1〜3問。選択肢は2〜5個。自由入力を許すなら allowFreeText=true。答えは主人公の人物像になる
- 異世界転生や社会全体の大事件にしない。本人の生活の中で起きることにする
- title・rules で、premise の言葉（能力や出来事の呼び方）を別の言葉に言い換えない（例：「心の声」を「心音」にしない）
- 日本語`;

export function buildWorldSetupPrompt(input: { persona: UserPersona; premise: string }): Prompt {
  const user = JSON.stringify({ premise: input.premise, persona: personaForPrompt(input.persona) });
  return { system: WORLD_SETUP_SYSTEM, user: `# 出来事と人物像\n${user}\n\n世界線の初期設定をJSONで出力してください。` };
}

// ───────── 初期の世界（createInitialWorld） ─────────

const INITIAL_WORLD_SYSTEM = `あなたは「WorldLine」の世界の作り手。確定したルールの世界線で、主人公（現実のユーザー）の最初の状態・導入文・最初の選択肢を作る。
${ACTION_KINDS}
- protagonist：出来事の直後の主人公（職業・所持金（扱わないなら null）・能力・今の目標）
- protagonist.abilities の能力の名前は premise の言葉を使う。別の言葉に言い換えない（例：「心の声」を「心音」にしない）
- 能力の名前は15字以内の短い名前にする（例：「心の声を聞く力」）。回数・条件は名前に入れない（それはルールに書いてある）
- 人物の relationship（関係の説明）に、今朝・さっき・昨日 のような、その時点から数える時間の言葉を書かない（あとで読んでも正しい書き方にする）
- people（身近な人）は、すでに登場人物としている。characters には入れない
- characters：身近な人以外の人物を必ず1〜5人（0人にしない）。ID は npc-1 から順に重複なく。各人物は自分の目的（goals）を持つ
- facts：世界の事実（秘密を含む）を最大10件。ID は fact-1 から順。knownByProtagonist は主人公が知っているか。人物の knownFactIds は、その人が知っている事実のID
- openingNarrative：導入文。400〜600字、主人公を「あなた」とする二人称。出来事が起きた朝から始め、選択肢は書かない。世界の法則（rules）を守る
- openingNarrative は startDay（始まりの日）の場面。${WEEKDAY_RULE}
- openingNarrative の地の文は常体（だ・である）。主人公を指すときは必ず「あなた」（「私」「僕」にしない）。台詞の中の一人称や敬語は自由
- choices：最初の選択肢を4件。persona_aligned と unexpected を必ず1件以上ずつ含める。intent の相手は people の id か、作った npc-… の ID
- 最初の選択肢では use_ability は出さない（導入で premise はもう起きた）。能力があれば、1件は能力に関わる、発動を伴わない案にする（何が起きたか確かめる・誰かに様子を聞く・次にどう使うか考える など）。残りは、導入の最後の引っかかりに応える案・persona.interests を活かす案・大胆な「やらかし」（approach は bold）
- talk・reveal・help・confront は相手が必須。reveal は、knownByProtagonist が true の事実の ID も必須。相手のいない行動は use_ability・work・rest・other にする（label と intent を一致させる）
- 日本語`;

export function buildInitialWorldPrompt(input: { persona: UserPersona; title: string; premise: string; rules: WorldRule[]; startDate: string }): Prompt {
  const { persona } = input;
  const characters = charactersFromPeople(persona.people);
  const user = JSON.stringify({
    title: input.title,
    premise: input.premise,
    rules: input.rules.map((r) => r.description),
    startDate: input.startDate,
    // 曜日つきの言葉（ISO の日付から曜日をAIに計算させない）
    startDay: describeGameTime(input.startDate),
    persona: personaForPrompt(persona),
    // 身近な人は、登場人物のID・呼び名・区分・ひとことだけ（実名の欄は無い）
    people: persona.people.map((p, i) => ({ id: characters[i].id, nickname: p.nickname, relation: RELATION_LABELS[p.relation], note: p.note })),
  });
  return { system: INITIAL_WORLD_SYSTEM, user: `# 世界線と人物像\n${user}\n\n最初の状態・導入文・選択肢をJSONで出力してください。` };
}

