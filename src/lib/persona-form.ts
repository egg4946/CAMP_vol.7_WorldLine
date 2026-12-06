/**
 * 「あなたのこと」フォームの値と、契約のリクエストへの変換（設計書 5.2）。
 */
import type { z } from "zod";
import { CreatePersonaRequest, type UpdatePersonaRequest } from "@/contracts/schemas";
import type { RelationKind } from "@/lib/engine/schema";
import type { Persona } from "@/lib/screen-api";

/** 選んだ「もしも」（sessionStorage） */
export const PREMISE_KEY = "wl.premise";

export type PersonaFormValues = {
  occupation: string;
  interests: string[];
  values: string[];
  dailyLife: string;
  storyPreference: { realism: number; surprise: number; conflict: number };
  people: { id?: string; nickname: string; relation: RelationKind; note: string }[];
};

export function emptyPersonaForm(): PersonaFormValues {
  return {
    occupation: "",
    interests: [],
    values: [],
    dailyLife: "",
    storyPreference: { realism: 70, surprise: 50, conflict: 40 },
    people: [],
  };
}

export function formFromPersona(p: Persona): PersonaFormValues {
  return {
    occupation: p.occupation,
    interests: [...p.interests],
    values: [...p.values],
    dailyLife: p.dailyLife,
    storyPreference: { ...p.storyPreference },
    people: p.people.map((person) => ({ id: person.id, nickname: person.nickname, relation: person.relation, note: person.note })),
  };
}

export function toCreatePersonaBody(v: PersonaFormValues): z.input<typeof CreatePersonaRequest> {
  return {
    occupation: v.occupation,
    interests: v.interests,
    values: v.values,
    dailyLife: v.dailyLife,
    storyPreference: v.storyPreference,
    people: v.people.map(({ nickname, relation, note }) => ({ nickname, relation, note })),
  };
}

const trimList = (list: string[]) => list.map((s) => s.trim());
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 変わった項目だけ。何も変わらなければ null。people は1人でも変われば一覧ごと送る（既存の人に id を付ける） */
export function toUpdatePersonaBody(original: Persona, v: PersonaFormValues): z.input<typeof UpdatePersonaRequest> | null {
  const body: z.input<typeof UpdatePersonaRequest> = {};
  if (v.occupation.trim() !== original.occupation) body.occupation = v.occupation;
  if (!same(trimList(v.interests), original.interests)) body.interests = v.interests;
  if (!same(trimList(v.values), original.values)) body.values = v.values;
  if (v.dailyLife.trim() !== original.dailyLife) body.dailyLife = v.dailyLife;
  if (!same(v.storyPreference, original.storyPreference)) body.storyPreference = v.storyPreference;

  const people = v.people.map(({ id, nickname, relation, note }) => (id === undefined ? { nickname, relation, note } : { id, nickname, relation, note }));
  const normalized = people.map((p) => ({ id: "id" in p ? p.id : undefined, nickname: p.nickname.trim(), relation: p.relation, note: p.note.trim() }));
  const before = original.people.map((p) => ({ id: p.id, nickname: p.nickname, relation: p.relation, note: p.note }));
  if (!same(normalized, before)) body.people = people;

  return Object.keys(body).length === 0 ? null : body;
}

function messageFor(path: PropertyKey[], code: string): [string, string] {
  const [field, index, sub] = path;
  switch (field) {
    case "occupation":
      return ["occupation", "職業を入れてください（50字まで）"];
    case "interests":
      if (index !== undefined) return ["interests", "興味は1つ30字までです"];
      return ["interests", code === "too_big" ? "興味は10個までです" : "興味を1つ以上選んでください"];
    case "values":
      if (index !== undefined) return ["values", "大事にしていることは1つ30字までです"];
      return ["values", code === "too_big" ? "大事にしていることは5個までです" : "大事にしていることを1つ以上選んでください"];
    case "dailyLife":
      return ["dailyLife", "日常のひとことは500字までです"];
    case "storyPreference":
      return ["storyPreference", "物語の雰囲気は0〜100で選んでください"];
    case "people":
      if (index === undefined) return ["people", "身近な人は8人までです"];
      if (sub === "nickname") return [`people.${String(index)}.nickname`, "呼び名を1〜20字で入れてください"];
      if (sub === "note") return [`people.${String(index)}.note`, "ひとことは100字までです"];
      return [`people.${String(index)}`, "関係を選んでください"];
    default:
      return ["form", "入力内容を確かめてください"];
  }
}

/** 送る前に契約のスキーマで確かめ、欄ごとの日本語のメッセージにする（キーは "interests"・"people.0.nickname" など） */
export function validatePersonaForm(v: PersonaFormValues, mode: "create" | "update"): Record<string, string> {
  // 修正モードでも、欄の制約は作成と同じ（id は検証に関係ないので外す）
  void mode;
  const result = CreatePersonaRequest.safeParse(toCreatePersonaBody(v));
  if (result.success) return {};
  const errors: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const [key, message] = messageFor(issue.path, issue.code);
    errors[key] ??= message;
  }
  return errors;
}
