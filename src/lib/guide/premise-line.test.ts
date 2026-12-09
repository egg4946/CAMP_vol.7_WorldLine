import { describe, expect, it, vi } from "vitest";
import { memoryStore } from "@/lib/browser-storage";
import { PREMISE_KEY } from "@/lib/persona-form";
import { readPremise, subscribeOnShow } from "./premise-line";

describe("subscribeOnShow", () => {
  it("購読した時点で一度知らせる（隠れていたページが表示し直されたときに読み直すため）", () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeOnShow(onChange);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(() => unsubscribe()).not.toThrow();
  });
});

describe("readPremise", () => {
  it("保存された「もしも」を読み、無ければ null", () => {
    const store = memoryStore();
    expect(readPremise(store)).toBeNull();
    store.set(PREMISE_KEY, "もしもA");
    expect(readPremise(store)).toBe("もしもA");
  });
});
