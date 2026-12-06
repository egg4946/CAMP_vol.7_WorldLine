import { describe, expect, it } from "vitest";
import { memoryStore } from "@/lib/browser-storage";
import { isForceFake, readFakeSettingsFromUrl, takeFakeError } from "./fake-error";

const url = (q: string) => new URL(`http://127.0.0.1:3000/worlds/new${q}`);

describe("takeFakeError", () => {
  it("createWorld 向けの規則は getWorld では取り出されず、createWorld で取り出される", () => {
    const store = memoryStore();
    readFakeSettingsFromUrl(url("?fake-error=AI_BUSY&fake-error-endpoint=createWorld"), store);
    expect(takeFakeError(store, "getWorld")).toBeNull();
    expect(takeFakeError(store, "createWorld")).toBe("AI_BUSY");
    expect(takeFakeError(store, "createWorld")).toBeNull();
  });

  it("count=2 なら createWorld で2回だけ返し、3回目は null", () => {
    const store = memoryStore();
    readFakeSettingsFromUrl(url("?fake-error=NETWORK_ERROR&fake-error-endpoint=createWorld&fake-error-count=2"), store);
    expect(takeFakeError(store, "createWorld")).toBe("NETWORK_ERROR");
    expect(takeFakeError(store, "createWorld")).toBe("NETWORK_ERROR");
    expect(takeFakeError(store, "createWorld")).toBeNull();
  });

  it("DONE_LOST を advanceWorldNode 向けに保存できる", () => {
    const store = memoryStore();
    readFakeSettingsFromUrl(url("?fake-error=DONE_LOST&fake-error-endpoint=advanceWorldNode"), store);
    expect(takeFakeError(store, "advanceWorldNode")).toBe("DONE_LOST");
  });
});

describe("readFakeSettingsFromUrl", () => {
  it("保存したあと、返す URL から偽の設定のクエリが消え、ほかのクエリは残る", () => {
    const store = memoryStore();
    const cleaned = readFakeSettingsFromUrl(
      url("?keep=1&fake-error=AI_BUSY&fake-error-endpoint=createWorldSetup&fake-error-count=3&fake-api=all"),
      store,
    );
    expect(cleaned.searchParams.get("keep")).toBe("1");
    for (const key of ["fake-error", "fake-error-endpoint", "fake-error-count", "fake-api"]) {
      expect(cleaned.searchParams.has(key), key).toBe(false);
    }
    expect(cleaned.pathname).toBe("/worlds/new");
    expect(isForceFake(store)).toBe(true);
  });

  it("fake-error-endpoint が無い・知らないID・知らないコードは保存しない", () => {
    for (const q of [
      "?fake-error=AI_BUSY",
      "?fake-error=AI_BUSY&fake-error-endpoint=noSuchEndpoint",
      "?fake-error=NO_SUCH_CODE&fake-error-endpoint=createWorld",
      "?fake-error=AI_BUSY&fake-error-endpoint=getHealth",
    ]) {
      const store = memoryStore();
      readFakeSettingsFromUrl(url(q), store);
      expect(takeFakeError(store, "createWorld"), q).toBeNull();
      expect(store.get("wl.fake.errors"), q).toBeNull();
    }
  });

  it("返した URL でもう一度読んでも規則は増えない", () => {
    const store = memoryStore();
    const cleaned = readFakeSettingsFromUrl(url("?fake-error=AI_BUSY&fake-error-endpoint=createWorld"), store);
    readFakeSettingsFromUrl(cleaned, store);
    expect(takeFakeError(store, "createWorld")).toBe("AI_BUSY");
    expect(takeFakeError(store, "createWorld")).toBeNull();
  });

  it("fake-api=off で forceFake を消す", () => {
    const store = memoryStore();
    readFakeSettingsFromUrl(url("?fake-api=all"), store);
    expect(isForceFake(store)).toBe(true);
    readFakeSettingsFromUrl(url("?fake-api=off"), store);
    expect(isForceFake(store)).toBe(false);
  });

  it("壊れた fake-error-count は1回として扱う", () => {
    const store = memoryStore();
    readFakeSettingsFromUrl(url("?fake-error=AI_BUSY&fake-error-endpoint=createWorld&fake-error-count=abc"), store);
    expect(takeFakeError(store, "createWorld")).toBe("AI_BUSY");
    expect(takeFakeError(store, "createWorld")).toBeNull();
  });
});
