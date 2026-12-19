import { describe, expect, it } from "vitest";
import { CreateWorldRequest } from "@/contracts/schemas";
import type { WorldSetupProposal } from "@/lib/screen-api";
import { draftFromProposal, hasRuleErrors, isSentDraft, keepsDraftOnPickAgain, keepsUnknownDraft, markCreateSent, matchesDraft, SetupDraftSchema, toCreateWorldBody, validateDraft } from "./setup-draft";

const PREMISE = "明日から10秒間だけ時間を止められるようになる";
const OWNER = { personaId: "p-1", source: "fake" } as const;
const proposal: WorldSetupProposal = {
  title: "10秒の猶予",
  premise: PREMISE,
  rules: [{ description: "1日3回まで" }, { description: "止めた間は誰も動けない" }],
  questions: [
    { id: "q1", text: "誰かに話す？", options: ["話す", "黙る"], allowFreeText: false },
    { id: "q2", text: "何に使う？", options: ["自分のため", "人のため"], allowFreeText: true },
    { id: "q3", text: "怖い？", options: ["怖い", "平気"], allowFreeText: false },
  ],
};

describe("draftFromProposal", () => {
  it("タイトル・ルールをそのまま写し、回答は空", () => {
    const d = draftFromProposal(PREMISE, proposal, OWNER);
    expect(d).toEqual({ premise: PREMISE, personaId: "p-1", source: "fake", proposal, title: "10秒の猶予", rules: ["1日3回まで", "止めた間は誰も動けない"], answers: {} });
  });
});

describe("matchesDraft（下書きを使ってよいか）", () => {
  const d = draftFromProposal(PREMISE, proposal, OWNER);
  it("「もしも」・人物像・作成元（本物か固定データか）がすべて同じなら使う", () => {
    expect(matchesDraft(d, { premise: PREMISE, personaId: "p-1", source: "fake" })).toBe(true);
  });
  it("固定データで作った下書きを、本物のAPIでは使わない（固定データのルールや回答を本物に送らない）", () => {
    expect(matchesDraft(d, { premise: PREMISE, personaId: "p-1", source: "real" })).toBe(false);
  });
  it("別の人物像の下書きは使わない", () => {
    expect(matchesDraft(d, { premise: PREMISE, personaId: "p-2", source: "fake" })).toBe(false);
  });
  it("別の「もしも」の下書きは使わない", () => {
    expect(matchesDraft(d, { premise: "別のもしも", personaId: "p-1", source: "fake" })).toBe(false);
  });
});

describe("SetupDraftSchema", () => {
  it("人物像と作成元を持たない古い形の下書きは読まない", () => {
    const old = { premise: PREMISE, proposal, title: "10秒の猶予", rules: ["1日3回まで"], answers: {} };
    expect(SetupDraftSchema.safeParse(old).success).toBe(false);
  });
  it("作成の結果不明（createSentAt）を持つ下書きを読める（再読み込みでも結果不明を残す）", () => {
    const marked = markCreateSent(draftFromProposal(PREMISE, proposal, OWNER), new Date("2026-12-07T10:00:00.000Z"));
    expect(SetupDraftSchema.parse(marked).createSentAt).toBe("2026-12-07T10:00:00.000Z");
  });
});

describe("markCreateSent（作成の結果不明を下書きに残す）", () => {
  it("最初に送った時刻を残し、作り直しても早いほうを保つ（最初の送信でできた世界線も候補に出す）", () => {
    const first = markCreateSent(draftFromProposal(PREMISE, proposal, OWNER), new Date("2026-12-07T10:00:00.000Z"));
    const again = markCreateSent(first, new Date("2026-12-07T10:05:00.000Z"));
    expect(again.createSentAt).toBe("2026-12-07T10:00:00.000Z");
  });
});

describe("toCreateWorldBody", () => {
  it("結果が CreateWorldRequest を通る", () => {
    const body = toCreateWorldBody("p-1", draftFromProposal(PREMISE, proposal, OWNER));
    expect(CreateWorldRequest.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ personaId: "p-1", title: "10秒の猶予", premise: PREMISE, rules: [{ description: "1日3回まで" }, { description: "止めた間は誰も動けない" }] });
  });

  it("回答の空の質問は answers に入らない、自由入力の回答もそのまま入る", () => {
    const d = { ...draftFromProposal(PREMISE, proposal, OWNER), answers: { q1: "話す", q2: "家族を守るため", q3: "  " } };
    expect(toCreateWorldBody("p-1", d).answers).toEqual([
      { questionText: "誰かに話す？", answer: "話す" },
      { questionText: "何に使う？", answer: "家族を守るため" },
    ]);
  });
});

describe("validateDraft", () => {
  const base = draftFromProposal(PREMISE, proposal, OWNER);

  it("正しい下書きならメッセージは無い", () => {
    expect(validateDraft(base)).toEqual({});
  });

  it("ルール0件・11件・タイトル51字でメッセージ", () => {
    expect(validateDraft({ ...base, rules: [] }).rules).toBeDefined();
    expect(validateDraft({ ...base, rules: Array.from({ length: 11 }, (_, i) => `ルール${i}`) }).rules).toBeDefined();
    expect(validateDraft({ ...base, title: "あ".repeat(51) }).title).toBeDefined();
  });

  it("空のルール・201字のルール・201字の回答は、その欄にメッセージ", () => {
    expect(validateDraft({ ...base, rules: ["ok", " "] })["rules.1"]).toBeDefined();
    expect(validateDraft({ ...base, rules: ["あ".repeat(201)] })["rules.0"]).toBeDefined();
    expect(validateDraft({ ...base, answers: { q2: "あ".repeat(201) } })["answers.q2"]).toBeDefined();
  });
});

describe("isSentDraft（保存中の下書きが、送ったときのものか）", () => {
  const sent = markCreateSent(draftFromProposal(PREMISE, proposal, OWNER), new Date("2026-12-07T10:00:00.000Z"));
  it("送ったときの下書き（同じ「もしも」・人物像・作成元・送った時刻）なら true", () => {
    expect(isSentDraft({ ...sent, title: "あとで直したタイトル" }, sent)).toBe(true);
  });
  it("下書きが無ければ false", () => {
    expect(isSentDraft(null, sent)).toBe(false);
  });
  it("画面を離れて別の「もしも」を選び始めた下書きは false（消したり、古い下書きで上書きしたりしない）", () => {
    expect(isSentDraft(draftFromProposal("別のもしも", proposal, OWNER), sent)).toBe(false);
  });
  it("同じ「もしも」でも、選び直して作った新しい下書き（送った印が無い）は false", () => {
    expect(isSentDraft(draftFromProposal(PREMISE, proposal, OWNER), sent)).toBe(false);
  });
  it("作成元が違えば false", () => {
    expect(isSentDraft({ ...sent, source: "real" }, sent)).toBe(false);
  });
});

describe("keepsUnknownDraft", () => {
  const sent = markCreateSent(draftFromProposal(PREMISE, proposal, OWNER), new Date("2026-12-09T10:00:00.000Z"));

  it("同じ人物像・作成元・もしもで、作成の結果が不明なら残す", () => {
    expect(keepsUnknownDraft(sent, PREMISE, OWNER)).toBe(true);
  });

  it("作成を送っていない下書きは残さない", () => {
    expect(keepsUnknownDraft(draftFromProposal(PREMISE, proposal, OWNER), PREMISE, OWNER)).toBe(false);
  });

  it("別のもしも・別の人物像・別の作成元・下書きなしなら残さない", () => {
    expect(keepsUnknownDraft(sent, "別のもしも", OWNER)).toBe(false);
    expect(keepsUnknownDraft(sent, PREMISE, { ...OWNER, personaId: "p-2" })).toBe(false);
    expect(keepsUnknownDraft(sent, PREMISE, { ...OWNER, source: "real" })).toBe(false);
    expect(keepsUnknownDraft(null, PREMISE, OWNER)).toBe(false);
  });
});

describe("keepsDraftOnPickAgain", () => {
  it("作成の結果が不明な下書きは、「もしもを選び直す」では消さない（同じもしもを選び直したら結果の確かめに戻す）", () => {
    const sent = markCreateSent(draftFromProposal(PREMISE, proposal, OWNER), new Date("2026-12-09T10:00:00.000Z"));
    expect(keepsDraftOnPickAgain(sent)).toBe(true);
  });

  it("作成を送っていない下書き・下書きなしなら消す", () => {
    expect(keepsDraftOnPickAgain(draftFromProposal(PREMISE, proposal, OWNER))).toBe(false);
    expect(keepsDraftOnPickAgain(null)).toBe(false);
  });
});

describe("hasRuleErrors", () => {
  it("ルールの誤りがあれば真", () => {
    expect(hasRuleErrors({ "rules.1": "ルールは1〜200字で書いてください" })).toBe(true);
    expect(hasRuleErrors({ rules: "ルールを1つ以上入れてください" })).toBe(true);
  });

  it("タイトルや答えだけの誤りなら偽", () => {
    expect(hasRuleErrors({ title: "タイトルを1〜50字で入れてください", "answers.q1": "回答は200字までです" })).toBe(false);
    expect(hasRuleErrors({})).toBe(false);
  });
});
