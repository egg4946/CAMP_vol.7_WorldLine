/**
 * 画面の決まった文言と、選択肢の候補・表示名。
 * 同意文と注意文は docs/product.md の文言をそのまま使う（変えない）。
 */
import type { z } from "zod";
import type { OutcomeLevel, PersonaFactCategory as PersonaFactCategorySchema, RelationKind, Stat, TimeSkip } from "@/lib/engine/schema";

type PersonaFactCategory = z.infer<typeof PersonaFactCategorySchema>;

/** 最初の入力の前に出す同意文（product.md） */
export const CONSENT_TEXT =
  "入力した内容は、物語を作るために外部のAIサービス（Groq、米国）で処理されます。AIサービス側には保存されません。";

/** 入力欄の近くに出す注意文（product.md） */
export const PRIVACY_NOTICE = "実名・住所・電話番号・他人を特定できる情報は書かないでください。";

/** 身近な人の登録の案内 */
export const PEOPLE_NOTICE = "あだ名や『友人A』などで登録してください";

/** タイトルに並べる「もしも」の例 */
export const PREMISE_EXAMPLES: readonly string[] = [
  "明日から10秒間だけ時間を止められるようになる",
  "口座に突然100億円が振り込まれる",
  "一日だけ透明人間になれる",
  "他人の心の声が1日1回だけ聞こえる",
  "寝るたびに1日前に戻ってしまう",
  "自分のSNSの投稿が、必ず現実になる",
];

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
