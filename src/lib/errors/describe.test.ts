import { describe, expect, it } from "vitest";
import { ApiClientError, type ApiClientErrorCode } from "@/lib/api/client";
import { ScreenApiUnavailableError } from "@/lib/screen-api";
import { ConsentCheckError } from "./consent-check";
import { ConsentMissingError } from "./consent-missing";
import { actionLabel, describeError, type ErrorPlace } from "./describe";

const err = (code: ApiClientErrorCode, message = "サーバーの説明") => new ApiClientError(code, message, null);
const PLACES: ErrorPlace[] = ["turn", "create", "update_persona", "persona", "world", "other"];

describe("describeError（設計書 8 の表）", () => {
  it("AI_BUSY → 混み合っています / retry", () => {
    expect(describeError(err("AI_BUSY"), "other")).toEqual({
      message: "AIが混み合っています。少し待ってからもう一度どうぞ",
      action: "retry",
      showServerMessage: false,
    });
  });

  it("AI_TIMEOUT・AI_UNAVAILABLE・AI_INVALID_OUTPUT → サーバーのメッセージ / retry", () => {
    for (const code of ["AI_TIMEOUT", "AI_UNAVAILABLE", "AI_INVALID_OUTPUT"] as const) {
      expect(describeError(err(code, `説明-${code}`), "other")).toEqual({ message: `説明-${code}`, action: "retry", showServerMessage: true });
    }
  });

  it("turn：AI_*・INTERNAL_ERROR（ストリームの error イベントから変えたもの）→ retry_same_request", () => {
    for (const code of ["AI_BUSY", "AI_TIMEOUT", "AI_UNAVAILABLE", "AI_INVALID_OUTPUT", "INTERNAL_ERROR"] as const) {
      expect(describeError(err(code), "turn")?.action, code).toBe("retry_same_request");
    }
  });

  it("turn：REQUEST_IN_PROGRESS → サーバーのメッセージ / retry_same_request", () => {
    expect(describeError(err("REQUEST_IN_PROGRESS", "処理中です"), "turn")).toEqual({
      message: "処理中です",
      action: "retry_same_request",
      showServerMessage: true,
    });
  });

  it("CONSENT_REQUIRED → 同意し直しの案内。サーバーは何も処理していないので、作成でも結果の確かめではなく送り直し", () => {
    expect(describeError(err("CONSENT_REQUIRED"), "turn")?.action).toBe("retry_same_request");
    for (const place of ["create", "persona", "update_persona", "other"] as const) {
      expect(describeError(err("CONSENT_REQUIRED"), place)?.action, place).toBe("retry");
    }
    expect(describeError(err("CONSENT_REQUIRED"), "create")?.message).toContain("同意");
  });

  it("turn：STREAM_INTERRUPTED・NETWORK_ERROR → 通信が途切れました / retry_same_request", () => {
    for (const code of ["STREAM_INTERRUPTED", "NETWORK_ERROR"] as const) {
      expect(describeError(err(code), "turn")).toEqual({ message: "通信が途切れました", action: "retry_same_request", showServerMessage: false });
    }
  });

  it("turn：CONFLICT → もう一度選んでください / choose_again", () => {
    expect(describeError(err("CONFLICT"), "turn")).toEqual({
      message: "この行動はもう選べません。もう一度選んでください",
      action: "choose_again",
      showServerMessage: false,
    });
  });

  it("turn：NOT_FOUND → この世界線は見つかりませんでした / go_worlds", () => {
    expect(describeError(err("NOT_FOUND"), "turn")).toMatchObject({ message: "この世界線は見つかりませんでした", action: "go_worlds" });
  });

  it("update_persona：CONFLICT → 最新の内容を読み込みました / reload_persona", () => {
    expect(describeError(err("CONFLICT"), "update_persona")).toMatchObject({
      message: "登録内容が変わっていました。最新の内容を読み込みました",
      action: "reload_persona",
    });
  });

  it("persona：NOT_FOUND → 最初から始めましょう / go_start、world：NOT_FOUND → go_worlds", () => {
    expect(describeError(err("NOT_FOUND"), "persona")).toMatchObject({ message: "最初から始めましょう", action: "go_start" });
    expect(describeError(err("NOT_FOUND"), "world")).toMatchObject({ message: "この世界線は見つかりませんでした", action: "go_worlds" });
  });

  it("other：INVALID_RESPONSE・INTERNAL_ERROR → うまく表示できませんでした / reload_page、NETWORK_ERROR → つながりませんでした / retry", () => {
    for (const code of ["INVALID_RESPONSE", "INTERNAL_ERROR"] as const) {
      expect(describeError(err(code), "other")).toMatchObject({ message: "うまく表示できませんでした", action: "reload_page" });
    }
    expect(describeError(err("NETWORK_ERROR"), "other")).toMatchObject({ message: "サーバーにつながりませんでした", action: "retry" });
  });

  it("create：NETWORK_ERROR・INVALID_RESPONSE・INTERNAL_ERROR → 作成できたか分かりませんでした / check_created（retry にしない）", () => {
    for (const code of ["NETWORK_ERROR", "INVALID_RESPONSE", "INTERNAL_ERROR"] as const) {
      expect(describeError(err(code), "create")).toMatchObject({ message: "作成できたか分かりませんでした", action: "check_created" });
    }
  });

  it("create：AI_* は retry", () => {
    for (const code of ["AI_BUSY", "AI_TIMEOUT", "AI_UNAVAILABLE", "AI_INVALID_OUTPUT"] as const) {
      expect(describeError(err(code), "create")?.action, code).toBe("retry");
    }
  });

  it("VALIDATION_ERROR・INVALID_REQUEST → 入力内容を確かめてください / retry（どの場所でも）", () => {
    for (const place of PLACES) {
      for (const code of ["VALIDATION_ERROR", "INVALID_REQUEST"] as const) {
        expect(describeError(err(code), place), `${place} ${code}`).toEqual({
          message: "入力内容を確かめてください",
          action: "retry",
          showServerMessage: false,
        });
      }
    }
  });

  it("AbortError → null", () => {
    expect(describeError(new DOMException("止めた", "AbortError"), "turn")).toBeNull();
  });

  it("ScreenApiUnavailableError → この機能は準備中です。 / none", () => {
    expect(describeError(new ScreenApiUnavailableError(), "other")).toEqual({ message: "この機能は準備中です。", action: "none", showServerMessage: false });
  });

  it("同意の確かめの失敗（ConsentCheckError）は、どこでも送る前の失敗として出し、「もう一度」で同意の確かめからやり直す（「作成できたか分かりません」にしない）", () => {
    for (const place of PLACES) {
      expect(describeError(new ConsentCheckError(err("NETWORK_ERROR")), place)).toEqual({
        message: "サーバーにつながりませんでした",
        action: "retry",
        showServerMessage: false,
      });
      // 契約外の応答・500 でも、入力を残したまま「もう一度」（作成の画面は「再読み込み」を扱わない）
      for (const code of ["INVALID_RESPONSE", "INTERNAL_ERROR"] as const) {
        expect(describeError(new ConsentCheckError(err(code)), place)).toEqual({
          message: "うまく表示できませんでした",
          action: "retry",
          showServerMessage: false,
        });
      }
    }
  });

  it("turn：ConsentMissingError → もう一度同意が必要です / retry_same_request", () => {
    expect(describeError(new ConsentMissingError(), "turn")).toEqual({
      message: "続けるには、もう一度同意が必要です。",
      action: "retry_same_request",
      showServerMessage: false,
    });
  });

  it("ApiClientError 以外は INVALID_RESPONSE 扱い", () => {
    expect(describeError(new Error("x"), "other")).toMatchObject({ message: "うまく表示できませんでした", action: "reload_page" });
    expect(describeError("x", "create")).toMatchObject({ action: "check_created" });
  });
});

describe("actionLabel", () => {
  it("切断の送り直しは「続きを取りに行く」、それ以外の送り直しは「もう一度」", () => {
    expect(actionLabel("retry_same_request", err("STREAM_INTERRUPTED"))).toBe("続きを取りに行く");
    expect(actionLabel("retry_same_request", err("AI_BUSY"))).toBe("もう一度");
    expect(actionLabel("retry", err("AI_BUSY"))).toBe("もう一度");
    expect(actionLabel("reload_page", err("INTERNAL_ERROR"))).toBe("再読み込み");
    expect(actionLabel("none", err("INTERNAL_ERROR"))).toBeNull();
  });
});
