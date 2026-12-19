/**
 * 画面の決まった文言と、選択肢の候補・表示名。
 * 同意文と注意文は docs/product.md の文言をそのまま使う（変えない）。
 */
import type { z } from "zod";
import type { HealthResponse } from "@/contracts/schemas";
import type { OutcomeLevel, PersonaFactCategory as PersonaFactCategorySchema, RelationKind, Stat, TimeSkip } from "@/lib/engine/schema";
import type { TourStepId } from "@/lib/guide/tour";

type PersonaFactCategory = z.infer<typeof PersonaFactCategorySchema>;

type AiProvider = z.infer<typeof HealthResponse>["aiProvider"];

/**
 * 最初の入力の前に出す同意文（product.md）。実際の送り先（AI_PROVIDER）ごとに、規約の事実だけを書く。
 * 保存の扱いは 2026-12-19 に各社の規約で確認した（設計書 2026-12-19-cloud-llm-design.md の 5）。
 * Gemini・OpenAI は課金したAPIキーで使う前提（無料枠のキーは入力が製品の改善に使われる）。
 */
const CONSENT_TEXTS: Record<AiProvider, string> = {
  groq: "入力した内容は、物語を作るために外部のAIサービス（Groq、米国）で処理されます。AIサービス側には保存されません。",
  gemini:
    "入力した内容は、物語を作るために外部のAIサービス（Google の Gemini API）で処理されます。Google は不正利用の監視のため、入力と出力を最大55日間記録し、Google の拠点がある国で一時的に保存することがあります。AIの学習には使われません。",
  openai:
    "入力した内容は、物語を作るために外部のAIサービス（OpenAI の API）で処理されます。OpenAI は不正利用の監視のため、入力と出力を最大30日間保存します（法律で必要な場合はそれ以上）。AIの学習には使われません。",
  lmstudio: "入力した内容は、物語を作るために、このPCの中のAI（LM Studio）で処理されます。外部には送りません。",
  mock: "入力した内容は、このアプリの中だけで扱います（AIは使わず、決まった文章を返します）。",
};

export function consentText(provider: AiProvider): string {
  return CONSENT_TEXTS[provider];
}

/** 入力欄の近くに出す注意文（product.md） */
export const PRIVACY_NOTICE = "実名・住所・電話番号・他人を特定できる情報は書かないでください。";

/** 身近な人の登録の案内 */
export const PEOPLE_NOTICE = "あだ名や『友人A』などで登録してください";

/** タイトルに並べる「もしも」の候補。開くたびに、この中から6つをランダムに出す（PREMISE_SHOWN_COUNT）。
 * 先頭の6つは、選び終わるまでの一瞬に出る */
export const PREMISE_EXAMPLES: readonly string[] = [
  "明日から10秒間だけ時間を止められるようになる",
  "口座に突然100億円が振り込まれる",
  "一日だけ透明人間になれる",
  "他人の心の声が1日1回だけ聞こえる",
  "寝るたびに1日前に戻ってしまう",
  "自分のSNSの投稿が、必ず現実になる",
  "目を閉じると、半径100m以内にいる人の居場所が分かるようになる",
  "目が覚めたら有名人になっていた。理由は誰も教えてくれない",
  "街中の自販機が、自分にだけ無料で買わせてくれる",
  "明日から、世界中の人が嘘をつけなくなる",
  "一度だけ、過去の自分に10文字のメッセージを送れる",
  "10年後の自分から、毎朝ひとことだけメッセージが届く",
  "選ばなかった進路に進んだ「もう一人の自分」が訪ねてくる",
  "親友と一週間だけ体が入れ替わる",
  "家の玄関が、一度でも行ったことのある場所につながる",
  "手に取った物に残る、持ち主の一番大切な思い出が見える",
  "誰かに忘れられるたびに、スマホに通知が来る",
  "真夜中に、自分がなくした物ばかり売っている店を見つける",
  "夢の中で練習したことが、現実でも上達する",
  "明日から、好きな人と夢の中で待ち合わせできる",
  "一日一つだけ、壊れた物を新品の状態に戻せる",
  "明日から、世界中の言葉を母語のように話せる",
  "初対面の人と握手すると、その人と過ごす未来の一場面が見える",
  "一生に一度だけ使える「どんな仕事にも就ける招待状」が届く",
  "毎晩、その日に出会った人の中から一人だけ、明日の幸運を選べる",
];

/** タイトルに一度に出す「もしも」の数 */
export const PREMISE_SHOWN_COUNT = 6;

export const OCCUPATION_OPTIONS: readonly string[] = ["大学生", "大学院生", "高校生", "会社員", "フリーター"];

export const INTEREST_OPTIONS: readonly string[] = [
  "ゲーム",
  "音楽",
  "映画・ドラマ",
  "アニメ・漫画",
  "スポーツ",
  "プログラミング",
  "料理",
  "旅行",
  "読書",
  "ファッション",
  "カフェ巡り",
  "SNS",
];

export const VALUE_OPTIONS: readonly string[] = [
  "自由",
  "仲間",
  "家族",
  "挑戦",
  "安定",
  "誠実さ",
  "楽しさ",
  "成長",
  "お金",
  "自分らしさ",
];

export const STAT_LABELS: Record<Stat, string> = {
  stamina: "体力",
  morale: "気力",
  reputation: "信用",
  mastery: "習熟",
};

export const RELATION_LABELS: Record<RelationKind, string> = {
  friend: "友人",
  school_work: "同じ学校や職場",
  family: "家族",
  partner: "恋人",
  senior_junior: "先輩後輩",
  other: "その他",
};

export const FACT_CATEGORY_LABELS: Record<PersonaFactCategory, string> = {
  basic: "基本情報",
  daily: "日常生活",
  ability: "能力や経験",
  value: "価値観",
  relation: "人間関係",
  tendency: "行動傾向",
};

export const OUTCOME_LABELS: Record<OutcomeLevel, string> = {
  success: "成功",
  partial: "一部成功",
  failure: "失敗",
};

export const CHOICE_KIND_LABELS: Record<"persona_aligned" | "unexpected", string> = {
  persona_aligned: "自分らしい",
  unexpected: "意外",
};

export const TIME_SKIP_LABELS: Record<TimeSkip, string> = {
  hours: "数時間",
  day: "1日",
  week: "1週間",
  month: "1か月",
  year: "1年",
};

// ---- はじめての人の案内（設計書 2026-12-09） ----

/** タイトルの「このゲームについて」（5.2） */
export const GAME_ABOUT: readonly string[] = [
  "現実のあなたが主人公。",
  "ありえない出来事が起きたあとの人生を、AIが物語にします。",
  "行動を選ぶたびに、未来が分かれていきます。",
];

export const GAME_DURATION = "ぜんぶで約5分";

/** タイトルの「もしも」のカードの案内（5.2） */
export const PREMISE_PICK_HINT = "↓ 気になる「もしも」を1つ選ぶと始まります";

/** 各画面の案内役のひとこと（5.3） */
export const STEP_GUIDES: Record<"profile" | "understanding" | "rules", string> = {
  profile: "ここで入れたことが、物語の主人公（あなた）になります。だいたいで大丈夫です。",
  understanding: "AIがあなたをこう読み取りました。違うものだけ「違う」にすれば十分です。",
  rules: "AIがこの世界のルールを考えました。このままで始めて大丈夫です。",
};

/** ターン画面（5.6） */
export const TIME_SKIP_QUESTION = "次の行動のあと、どれくらい先まで見る？";
export const CHOICE_INTRO = "行動を選ぶと、その結果と、その先の未来が描かれます";
export const CHOICE_KIND_HELP = "自分らしい＝あなたらしい行動　意外＝ふだんのあなたならしない行動";
export const BRANCH_TREE_HELP = "前のターンを選ぶと、そこから別の未来をやり直せます";

/** 主人公の数値の説明（行動の設計書 §6.1 主人公の数値） */
export const STAT_HELP: Record<Stat, string> = {
  stamina: "体を使う・能力を使う行動に効く",
  morale: "挑む・続ける行動に効く。失敗が続くと下がる",
  reputation: "周りからの評価。人に頼む・説得する行動に効く",
  mastery: "ありえない力をどれだけ扱えるか",
};

/** 登場人物の信頼の説明（行動の設計書 §6.2。主人公の数値の「信用」と取り違えないように） */
export const TRUST_HELP = "信頼：この人があなたをどれだけ信じているか。この人への行動が成功しやすくなる";

/** 登場人物のひとこと：信頼の段階（0〜19・20〜39・40〜59・60〜79・80〜100）ごとの、その人から見たあなた */
export const TRUST_COMMENTS: readonly (readonly string[])[] = [
  ["……正直、まだ信用できない", "あなたとは、少し距離を置きたい", "何を考えているのか、よく分からない"],
  ["悪い人じゃないとは思うけど……", "まだ様子見、かな", "本音はまだ話せそうにない"],
  ["ふつうに話せる相手、くらいかな", "あなたのこと、もう少し知りたい", "頼られたら、少しは手を貸すよ"],
  ["あなたのことは、けっこう頼りにしてる", "困ったら、相談してもいいかな", "一緒にいると、なんだか安心する"],
  ["あなたになら、何でも話せる", "何があっても、あなたの味方だよ", "あなたのことは、心から信じてる"],
];

/** ターン画面のツアーの吹き出し（5.7） */
export const TOUR_TEXT: Record<TourStepId, string> = {
  story: "これが、あなたの別の人生の物語です",
  time: "次の行動のあと、どれくらい先まで見るかを選べます",
  choices: "行動を選ぶと物語が進みます。うまくいくかは、あなたの数値しだいです",
  stats: "行動の結果で、数値が上がったり下がったりします",
  tree: "前のターンに戻って、別の未来を選び直せます",
};

export const TOUR_LABELS = { next: "次へ", skip: "とばす", done: "わかった", replay: "遊び方" } as const;

/** 世界のルール（5.5） */
export const RULES_EDIT_LABEL = "ルールを手直しする";
export const RULES_LOCK_HINT = "ルールは作成後に変更できません";

/** 人物像の推測が終わって、項目が1件も無いとき（設計書 2026-12-19 試遊2回目 3） */
export const INFER_EMPTY_NOTICE = "AIが新しく読み取れたことはありませんでした。「もう一度推測する」か、このまま進めます。";

/** ルール違反で失敗したときに、ターンの結果の欄に添える理由（設計書 2026-12-19 試遊2回目 11） */
export const RULE_VIOLATION_NOTE = "世界のルール上できない行動でした";
