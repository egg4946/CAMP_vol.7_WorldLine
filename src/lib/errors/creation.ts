/**
 * 作成のAPI（createPersona・createPersonaFact・createWorld）の結果が分からなくなったとき（設計書 8）。
 * 自動で再送も、自動で開くこともしない。候補を並べて、利用者が選ぶ。
 */
import { ApiClientError } from "@/lib/api/client";
import { ConsentCheckError } from "./consent-check";
import { ScreenApiUnavailableError, type Persona, type PersonaFact, type WorldSummary } from "@/lib/screen-api";

/** 端末とサーバーの時計のずれを見込んで、候補を広げる幅（自動では開かないので広げても害が無い） */
export const CANDIDATE_CLOCK_MARGIN_MS = 120_000;

export function isUnknownCreationResult(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") return false;
  // 準備中は送る前に止めているので、結果不明ではない（「準備中」と出す）
  if (error instanceof ScreenApiUnavailableError) return false;
  // 同意の送り先を確かめられなかった：作成のリクエストは送っていない
  if (error instanceof ConsentCheckError) return false;
  if (!(error instanceof ApiClientError)) return true;
  return error.code === "NETWORK_ERROR" || error.code === "INVALID_RESPONSE" || error.code === "INTERNAL_ERROR";
}

/** 送った時刻 − 2分 以降に作られた世界線（新しい順）。同じタイトルでも区別せずに並べる */
export function worldCandidates(worlds: WorldSummary[], sentAt: Date): WorldSummary[] {
  const since = sentAt.getTime() - CANDIDATE_CLOCK_MARGIN_MS;
  return worlds
    .filter((w) => Date.parse(w.createdAt) >= since)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** 読み直した人物像の中で、送った内容と同じ（前後の空白は無視）項目 */
export function factCandidates(persona: Persona, content: string): PersonaFact[] {
  const target = content.trim();
  return persona.facts.filter((f) => f.content.trim() === target);
}
