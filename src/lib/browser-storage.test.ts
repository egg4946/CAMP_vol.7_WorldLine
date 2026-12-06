import { describe, expect, it } from "vitest";
import { z } from "zod";
import { localStore, memoryStore, readJson, sessionStore, writeJson } from "./browser-storage";

describe("memoryStore", () => {
  it("書いた値を読み、消せる", () => {
    const store = memoryStore();
    store.set("a", "1");
    expect(store.get("a")).toBe("1");
    store.remove("a");
    expect(store.get("a")).toBeNull();
  });
});

describe("localStore / sessionStore", () => {
  it("ブラウザ以外では中身を持つ器（メモリ）を返す", () => {
    for (const store of [localStore(), sessionStore()]) {
      store.set("k", "v");
      expect(store.get("k")).toBe("v");
    }
  });
});

describe("readJson / writeJson", () => {
  const Schema = z.object({ n: z.number() });

  it("書いたJSONをスキーマで読める", () => {
    const store = memoryStore();
    writeJson(store, "k", { n: 1 });
    expect(readJson(store, "k", Schema)).toEqual({ n: 1 });
  });

  it("無いキーは null", () => {
    expect(readJson(memoryStore(), "k", Schema)).toBeNull();
  });

  it("スキーマに合わない値は null を返し、キーを消す", () => {
    const store = memoryStore();
    store.set("k", JSON.stringify({ n: "x" }));
    expect(readJson(store, "k", Schema)).toBeNull();
    expect(store.get("k")).toBeNull();
  });

  it("JSONとして壊れた値は null を返し、キーを消す", () => {
    const store = memoryStore();
    store.set("k", "{");
    expect(readJson(store, "k", Schema)).toBeNull();
    expect(store.get("k")).toBeNull();
  });
});
