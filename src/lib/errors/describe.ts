/**
 * エラーの見せ方（設計書 8 の表）。どこで起きたか（place）で、文言と次の手（action）を決める。
 */
import { ApiClientError, type ApiClientErrorCode } from "@/lib/api/client";
import { ScreenApiUnavailableError } from "@/lib/screen-api";
import { ConsentCheckError } from "./consent-check";
import { ConsentMissingError } from "./consent-missing";

export type ErrorPlace = "turn" | "create" | "update_persona" | "persona" | "world" | "other";

export type ErrorAction =
  | "retry"
  | "retry_same_request"
  | "fetch_again"
  | "choose_again"
  | "reload_persona"
  | "go_start"
  | "go_worlds"
  | "reload_page"
  | "check_created"
  | "none";

export type ErrorDescription = { message: string; action: ErrorAction; showServerMessage: boolean };

const MSG = {
  busy: "AIが混み合っています。少し待ってからもう一度どうぞ",
  interrupted: "通信が途切れました",
  chooseAgain: "この行動はもう選べません。もう一度選んでください",
  personaChanged: "登録内容が変わっていました。最新の内容を読み込みました",
  start: "最初から始めましょう",
  worldMissing: "この世界線は見つかりませんでした",
  invalidInput: "入力内容を確かめてください",
  broken: "うまく表示できませんでした",
  offline: "サーバーにつながりませんでした",
  consentAgain: "AIの送り先への同意を確かめられませんでした。もう一度押して、同意し直してください",
  unknownCreation: "作成できたか分かりませんでした",
} as const;

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

const own = (message: string, action: ErrorAction): ErrorDescription => ({ message, action, showServerMessage: false });
const server = (message: string, action: ErrorAction): ErrorDescription => ({ message, action, showServerMessage: true });

export function describeError(error: unknown, place: ErrorPlace): ErrorDescription | null {
  if (isAbortError(error)) return null;
  if (error instanceof ScreenApiUnavailableError) return own(error.message, "none");
  // 送る前に送り先を確かめられなかった：何も送っていないので、結果不明にしない。
  // 文言は問い合わせの失敗に合わせ、次の手はいつも「もう一度」（入力を残したまま、同意の確かめからやり直す）
  if (error instanceof ConsentCheckError) {
    const reason = describeError(error.reason, "other");
    return reason && own(reason.message, "retry");
  }
  if (error instanceof ConsentMissingError) return own(error.message, place === "turn" ? "retry_same_request" : "retry");

  const code: ApiClientErrorCode = error instanceof ApiClientError ? error.code : "INVALID_RESPONSE";
  const message = error instanceof ApiClientError ? error.message : MSG.broken;
  // ターンは requestId で照合されるので、保存されていてもいなくても同じ入力一式で送り直してよい
  const retry: ErrorAction = place === "turn" ? "retry_same_request" : "retry";

  switch (code) {
    case "VALIDATION_ERROR":
    case "INVALID_REQUEST":
      return own(MSG.invalidInput, "retry");
    case "AI_BUSY":
      return own(MSG.busy, retry);
    case "AI_TIMEOUT":
    case "AI_UNAVAILABLE":
    case "AI_INVALID_OUTPUT":
      return server(message, retry);
    case "REQUEST_IN_PROGRESS":
      return server(message, retry);
    case "CONSENT_REQUIRED":
      // サーバーは何も処理していない（作成も保存もしていない）。送り直す前に、今の送り先で同意を確かめ直す
      return own(MSG.consentAgain, retry);
    case "CONFLICT":
      if (place === "turn") return own(MSG.chooseAgain, "choose_again");
      if (place === "update_persona") return own(MSG.personaChanged, "reload_persona");
      return server(message, "retry");
    case "NOT_FOUND":
      if (place === "turn" || place === "world") return own(MSG.worldMissing, "go_worlds");
      if (place === "other") return own(MSG.broken, "reload_page");
      return own(MSG.start, "go_start");
    case "STREAM_INTERRUPTED":
    case "NETWORK_ERROR":
      if (place === "turn") return own(MSG.interrupted, "retry_same_request");
      if (place === "create") return own(MSG.unknownCreation, "check_created");
      return own(MSG.offline, "retry");
    case "INVALID_RESPONSE":
    case "INTERNAL_ERROR":
      if (place === "turn") return own(MSG.broken, "retry_same_request");
      if (place === "create") return own(MSG.unknownCreation, "check_created");
      return own(MSG.broken, "reload_page");
  }
}

/** ボタンの文言。押すものが無ければ null */
export function actionLabel(action: ErrorAction, error: unknown): string | null {
  switch (action) {
    case "retry":
      return "もう一度";
    case "retry_same_request": {
      const code = error instanceof ApiClientError ? error.code : null;
      return code === "STREAM_INTERRUPTED" || code === "NETWORK_ERROR" ? "続きを取りに行く" : "もう一度";
    }
    case "fetch_again":
      return "読み直す";
    case "choose_again":
      return "選び直す";
    case "reload_persona":
      return "最新の内容を読み込む";
    case "go_start":
      return "最初から始める";
    case "go_worlds":
      return "世界線の一覧へ";
    case "reload_page":
      return "再読み込み";
    case "check_created":
      return "作成できたか確かめる";
    case "none":
      return null;
  }
}
