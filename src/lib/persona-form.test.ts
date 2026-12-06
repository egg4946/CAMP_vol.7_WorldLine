import { describe, expect, it } from "vitest";
import { CreatePersonaRequest, UpdatePersonaRequest } from "@/contracts/schemas";
import type { Persona } from "@/lib/screen-api";
import { emptyPersonaForm, formFromPersona, toCreatePersonaBody, toUpdatePersonaBody, validatePersonaForm, type PersonaFormValues } from "./persona-form";

function filled(overrides: Partial<PersonaFormValues> = {}): PersonaFormValues {
  return { ...emptyPersonaForm(), occupation: "大学生", interests: ["ゲーム"], values: ["自由"], ...overrides };
}

const NOW = "2026-12-06T10:00:00.000Z";
const original: Persona = {
  id: "p-1",
  occupation: "大学生",
  interests: ["ゲーム", "音楽"],
  values: ["自由"],
  dailyLife: "授業",
  facts: [],
  storyPreference: { realism: 70, surprise: 50, conflict: 40 },
  people: [
    { id: "person-1", nickname: "タク", relation: "friend", note: "お調子者" },
    { id: "person-2", nickname: "母", relation: "family", note: "" },
  ],
  createdAt: NOW,
  updatedAt: NOW,
};

describe("emptyPersonaForm", () => {
  it("雰囲気は 70/50/40、ほかは空", () => {
    expect(emptyPersonaForm()).toEqual({
      occupation: "",
      interests: [],
      values: [],
      dailyLife: "",
      storyPreference: { realism: 70, surprise: 50, conflict: 40 },
      people: [],
    });
  });
});

describe("toCreatePersonaBody", () => {
  it("結果が CreatePersonaRequest を通る（身近な人0人）", () => {
    expect(CreatePersonaRequest.safeParse(toCreatePersonaBody(filled())).success).toBe(true);
  });

  it("身近な人8人・上限いっぱいの文字数でも通る", () => {
    const v = filled({
      occupation: "あ".repeat(50),
      interests: Array.from({ length: 10 }, (_, i) => `${i}`.padEnd(30, "い")),
      values: Array.from({ length: 5 }, (_, i) => `${i}`.padEnd(30, "う")),
      dailyLife: "え".repeat(500),
      people: Array.from({ length: 8 }, (_, i) => ({ nickname: `${i}`.padEnd(20, "お"), relation: "other" as const, note: "か".repeat(100) })),
    });
    const result = CreatePersonaRequest.safeParse(toCreatePersonaBody(v));
    expect(result.success).toBe(true);
  });

  it("既存の人の id は作成では送らない", () => {
    const body = toCreatePersonaBody(filled({ people: [{ id: "x", nickname: "タク", relation: "friend", note: "" }] }));
    expect(body.people).toEqual([{ nickname: "タク", relation: "friend", note: "" }]);
  });
});

describe("toUpdatePersonaBody", () => {
  it("何も変えなければ null", () => {
    expect(toUpdatePersonaBody(original, formFromPersona(original))).toBeNull();
  });

  it("職業だけ変えたら { occupation } だけ", () => {
    const body = toUpdatePersonaBody(original, { ...formFromPersona(original), occupation: "会社員" });
    expect(body).toEqual({ occupation: "会社員" });
    expect(UpdatePersonaRequest.safeParse(body).success).toBe(true);
  });

  it("身近な人の ひとこと だけ変えたら people を一覧ごと送り、既存の人に id が付く", () => {
    const form = formFromPersona(original);
    form.people[1] = { ...form.people[1], note: "優しい" };
    form.people.push({ nickname: "ユイ", relation: "school_work", note: "" });
    const body = toUpdatePersonaBody(original, form);
    expect(body).toEqual({
      people: [
        { id: "person-1", nickname: "タク", relation: "friend", note: "お調子者" },
        { id: "person-2", nickname: "母", relation: "family", note: "優しい" },
        { nickname: "ユイ", relation: "school_work", note: "" },
      ],
    });
    expect(UpdatePersonaRequest.safeParse(body).success).toBe(true);
  });

  it("全員消したら people: []", () => {
    expect(toUpdatePersonaBody(original, { ...formFromPersona(original), people: [] })).toEqual({ people: [] });
  });

  it("前後の空白だけの違いは変わったとみなさない", () => {
    expect(toUpdatePersonaBody(original, { ...formFromPersona(original), occupation: " 大学生 " })).toBeNull();
  });
});

describe("validatePersonaForm", () => {
  it("興味0件・価値観6件・呼び名21字でそれぞれの欄にメッセージ", () => {
    const errors = validatePersonaForm(
      filled({
        interests: [],
        values: ["a", "b", "c", "d", "e", "f"],
        people: [{ nickname: "あ".repeat(21), relation: "friend", note: "" }],
      }),
      "create",
    );
    expect(errors.interests).toMatch(/興味/);
    expect(errors.values).toMatch(/5/);
    expect(errors["people.0.nickname"]).toMatch(/呼び名/);
    expect(errors.occupation).toBeUndefined();
  });

  it("正しい入力ならメッセージは無い（修正モードで既存の人に id があっても）", () => {
    expect(validatePersonaForm(filled(), "create")).toEqual({});
    expect(validatePersonaForm(formFromPersona(original), "update")).toEqual({});
  });

  it("職業が空ならメッセージ", () => {
    expect(validatePersonaForm(filled({ occupation: "  " }), "create").occupation).toBeDefined();
  });
});
