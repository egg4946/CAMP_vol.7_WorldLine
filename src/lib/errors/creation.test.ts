import { describe, expect, it } from "vitest";
import { ApiClientError, type ApiClientErrorCode } from "@/lib/api/client";
import { ScreenApiUnavailableError, type Persona, type WorldSummary } from "@/lib/screen-api";
import { ConsentCheckError } from "./consent-check";
import { CANDIDATE_CLOCK_MARGIN_MS, factCandidates, isUnknownCreationResult, worldCandidates } from "./creation";

const SENT_AT = new Date("2026-12-06T10:00:00.000Z");

function world(id: string, createdAt: Date, title = "10秒の猶予"): WorldSummary {
  const iso = createdAt.toISOString();
  return { id, title, premise: "もしも", nodeCount: 1, latestNodeId: `${id}-n`, createdAt: iso, updatedAt: iso };
}

describe("worldCandidates", () => {
  it("境界の時刻：sentAt - 2分ちょうどは入る、-1ms は入らない、sentAt より後は入る", () => {
    const edge = new Date(SENT_AT.getTime() - CANDIDATE_CLOCK_MARGIN_MS);
    const before = new Date(edge.getTime() - 1);
    const after = new Date(SENT_AT.getTime() + 5000);
    const ids = worldCandidates([world("edge", edge), world("before", before), world("after", after)], SENT_AT).map((w) => w.id);
    expect(ids).toContain("edge");
    expect(ids).toContain("after");
    expect(ids).not.toContain("before");
    expect(CANDIDATE_CLOCK_MARGIN_MS).toBe(120_000);
  });

  it("同じタイトルの世界線が2つあれば2つとも並べ、新しい順", () => {
    const a = world("a", new Date(SENT_AT.getTime() + 1000));
    const b = world("b", new Date(SENT_AT.getTime() + 3000));
    expect(worldCandidates([a, b], SENT_AT).map((w) => w.id)).toEqual(["b", "a"]);
  });

  it("候補0件なら空", () => {
    expect(worldCandidates([world("old", new Date("2026-12-01T00:00:00Z"))], SENT_AT)).toEqual([]);
  });
});

describe("factCandidates", () => {
  it("前後の空白だけ違う内容は同じとみなす", () => {
    const persona = {
      facts: [
        { id: "f1", category: "daily", content: "  夜型 ", source: "user", status: "confirmed" },
        { id: "f2", category: "daily", content: "朝型", source: "user", status: "confirmed" },
      ],
    } as Pick<Persona, "facts"> as Persona;
    expect(factCandidates(persona, "夜型\n").map((f) => f.id)).toEqual(["f1"]);
  });
});

describe("isUnknownCreationResult", () => {
  const err = (code: ApiClientErrorCode) => new ApiClientError(code, "x", null);

  it("NETWORK_ERROR・INVALID_RESPONSE・INTERNAL_ERROR は true", () => {
    for (const code of ["NETWORK_ERROR", "INVALID_RESPONSE", "INTERNAL_ERROR"] as const) expect(isUnknownCreationResult(err(code))).toBe(true);
  });

  it("AI_BUSY・VALIDATION_ERROR・NOT_FOUND・INVALID_REQUEST は false", () => {
    for (const code of ["AI_BUSY", "VALIDATION_ERROR", "NOT_FOUND", "INVALID_REQUEST"] as const) expect(isUnknownCreationResult(err(code))).toBe(false);
  });

  it("中断（AbortError）は false", () => {
    expect(isUnknownCreationResult(new DOMException("x", "AbortError"))).toBe(false);
  });

  it("準備中（ScreenApiUnavailableError）は送っていないので false", () => {
    expect(isUnknownCreationResult(new ScreenApiUnavailableError())).toBe(false);
  });

  it("同意の確かめ（送り先の問い合わせ）の失敗は、作成のリクエストを送っていないので false", () => {
    expect(isUnknownCreationResult(new ConsentCheckError(err("NETWORK_ERROR")))).toBe(false);
    expect(isUnknownCreationResult(new ConsentCheckError(err("INVALID_RESPONSE")))).toBe(false);
  });

  it("ApiClientError 以外の想定外のエラーは true（契約違反と同じ扱い）", () => {
    expect(isUnknownCreationResult(new TypeError("x"))).toBe(true);
  });
});
