import { describe, expect, it } from "vitest";
import { CreateWorldRequest } from "@/contracts/schemas";
import type { WorldSetupProposal } from "@/lib/screen-api";
import { draftFromProposal, toCreateWorldBody, validateDraft } from "./setup-draft";

const PREMISE = "明日から10秒間だけ時間を止められるようになる";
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
    const d = draftFromProposal(PREMISE, proposal);
    expect(d).toEqual({ premise: PREMISE, proposal, title: "10秒の猶予", rules: ["1日3回まで", "止めた間は誰も動けない"], answers: {} });
  });
});

describe("toCreateWorldBody", () => {
  it("結果が CreateWorldRequest を通る", () => {
    const body = toCreateWorldBody("p-1", draftFromProposal(PREMISE, proposal));
    expect(CreateWorldRequest.safeParse(body).success).toBe(true);
    expect(body).toMatchObject({ personaId: "p-1", title: "10秒の猶予", premise: PREMISE, rules: [{ description: "1日3回まで" }, { description: "止めた間は誰も動けない" }] });
  });

  it("回答の空の質問は answers に入らない、自由入力の回答もそのまま入る", () => {
    const d = { ...draftFromProposal(PREMISE, proposal), answers: { q1: "話す", q2: "家族を守るため", q3: "  " } };
    expect(toCreateWorldBody("p-1", d).answers).toEqual([
      { questionText: "誰かに話す？", answer: "話す" },
      { questionText: "何に使う？", answer: "家族を守るため" },
    ]);
  });
});

describe("validateDraft", () => {
  const base = draftFromProposal(PREMISE, proposal);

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
