/**
 * 固定データの文面と、決まった値を作る小さな関数（開発中だけ使う）。
 */
import type { z } from "zod";
import type { PersonaFact, TimeSkip } from "@/contracts/schemas";

/** 文字列から決まった数を作る（FNV-1a） */
export function hashOf(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** ゲーム内の最初の日時 */
export const GAME_START = "2026-12-08T18:40:00+09:00";

const SKIP_MINUTES: Record<z.infer<typeof TimeSkip>, number> = {
  hours: 3 * 60,
  day: 24 * 60,
  week: 7 * 24 * 60,
  month: 30 * 24 * 60,
  year: 365 * 24 * 60,
};

/** ゲーム内の日時を進める（時差の表記はそのまま残す） */
export function addGameTime(currentDate: string, skip: z.infer<typeof TimeSkip>): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(.*)$/.exec(currentDate);
  if (!m) return currentDate;
  const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  const d = new Date(base + SKIP_MINUTES[skip] * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const offset = m[6] === "" ? "" : m[6];
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:00${offset}`;
}

/** AIの推測の候補（上から順に、まだ無いものを足す） */
export const INFERENCE_CANDIDATES: ReadonlyArray<Pick<z.infer<typeof PersonaFact>, "category" | "content">> = [
  { category: "tendency", content: "新しいことには、まず様子を見てから飛び込む" },
  { category: "value", content: "人に頼るより、自分で何とかしたい" },
  { category: "daily", content: "夜のほうが集中できる" },
  { category: "relation", content: "少人数の気心の知れた仲間といるのが好き" },
  { category: "ability", content: "調べものを始めると止まらない" },
  { category: "tendency", content: "決める前に、いくつか案を比べたくなる" },
  { category: "value", content: "約束は守りたい" },
  { category: "daily", content: "休みの日は家でゆっくり過ごすことが多い" },
];

export function setupTitle(premise: string): string {
  return `もしも、${premise}`.slice(0, 50);
}

export function setupRules(premise: string): string[] {
  const head = premise.slice(0, 60);
  return [
    `「${head}」は、この世界であなたにだけ起きている`,
    "その力や出来事には、はっきりした限界がある",
    "周りの人は、最初はそのことを知らない",
  ];
}

export const SETUP_QUESTIONS = [
  {
    text: "この出来事が起きたら、最初に誰かに話す？",
    options: ["すぐ誰かに話す", "しばらく黙っておく", "信頼できる1人にだけ話す"],
    allowFreeText: false,
  },
  {
    text: "この力（出来事）を、何のために使いたい？",
    options: ["自分の生活を良くするため", "身近な人のため", "まだ決めない"],
    allowFreeText: true,
  },
] as const;

export function introNarrative(premise: string, occupation: string, names: string[]): string {
  const friend = names[0] ?? "知り合い";
  return [
    `その日の夕方、いつものように${occupation}としての一日を終えかけたころだった。`,
    `「${premise}」――頭の中でその言葉が何度も響き、気づいたときには、世界の手ざわりが少しだけ変わっていた。`,
    "窓の外では街の明かりがともりはじめ、帰り道を急ぐ人たちの足音が遠くに聞こえる。",
    `スマートフォンが震えた。${friend}からのメッセージだ。「今日、ちょっと変なことなかった？」`,
    "あなたは画面を見つめたまま、返事を打つ手を止めた。これは偶然なのか、それとも――。",
    "まだ誰も、この変化に気づいていない。最初の一歩をどう踏み出すかは、あなた次第だ。",
  ].join("\n\n");
}

export const CHOICE_LABELS = {
  persona_aligned: ["まずは落ち着いて、何が起きたのか調べる", "信頼できる人に相談してみる", "いつもどおりに過ごして様子を見る", "メモを取りながら、少しずつ試してみる"],
  unexpected: ["思い切って、人前で試してみる", "誰にも言わずに遠くへ出かける", "見知らぬ人に声をかけてみる"],
} as const;

export const STREAM_EVENTS = [
  { title: "見知らぬ番号からの着信", category: "accident" },
  { title: "街の様子が少しおかしい", category: "world_change" },
  { title: "友人からの思いがけない誘い", category: "relationship" },
  { title: "ニュースで流れた奇妙な話", category: "society" },
] as const;

export const NARRATIVE_LINES = [
  "あなたは小さく息を吸い、決めたとおりに動きはじめた。",
  "最初のうちは、何も変わらないように思えた。",
  "けれど少しずつ、周りの空気が違って見えてくる。",
  "すれ違った人が、一瞬だけこちらを振り返った。",
  "心臓の音が、いつもより大きく聞こえる。",
  "思っていたより簡単だった――と言いかけて、言葉を飲み込んだ。",
  "遠くで、誰かが名前を呼んだ気がした。",
  "夕方の光が長い影をつくり、時間がゆっくり流れていく。",
  "ポケットの中のスマートフォンが、また震えた。",
  "あなたは足を止め、これから先のことを考えた。",
];
