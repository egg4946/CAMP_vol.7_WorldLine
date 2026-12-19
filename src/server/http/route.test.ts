import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CONSENT_HEADER, defineEndpoint } from "@/contracts/endpoint";
import { ApiErrorBody } from "@/contracts/errors";
import { consentVersion } from "@/lib/consent";
import { aiProvider } from "@/server/ai/config";
import { AiError } from "@/server/ai/errors";
import { ApiError } from "./api-error";
import { route, streamRoute } from "./route";

// テストはNext.jsのリクエストの外で動くので、Next.jsの関数は何もしないものに置き換える
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ unstable_rethrow: () => {} }));

const thing = defineEndpoint({
  id: "testThing",
  availability: "available",
  player: "none",
  method: "post",
  path: "/api/things/{thingId}",
  tag: "Test",
  summary: "test",
  params: z.object({ thingId: z.string().min(1) }),
  body: z.object({ name: z.string().min(1), count: z.number().default(1) }),
  response: { kind: "json", status: 201, schema: z.object({ id: z.string(), name: z.string(), count: z.number() }), description: "ok" },
  errors: ["NOT_FOUND", "AI_UNAVAILABLE"],
});

const StreamEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("tick"), n: z.number() }),
  z.object({ type: z.literal("done") }),
  z.object({ type: z.literal("error"), error: ApiErrorBody }),
]);
type StreamEvent = z.infer<typeof StreamEvent>;

const stream = defineEndpoint({
  id: "testStream",
  availability: "available",
  player: "none",
  method: "post",
  path: "/api/streams",
  tag: "Test",
  summary: "test",
  response: { kind: "sse", status: 200, schema: StreamEvent, terminalEventTypes: ["done", "error"], description: "ok" },
  errors: ["NOT_FOUND", "AI_TIMEOUT"],
});

const post = (body: unknown, contentType: string | null = "application/json") =>
  new Request("http://localhost/api/things/t1", {
    method: "POST",
    // headers を省略すると、文字列の本文には fetch が text/plain を付ける。null なら Content-Type を消して送る
    headers: contentType === null ? {} : { "Content-Type": contentType },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const withoutContentType = (req: Request) => {
  const headers = new Headers(req.headers);
  headers.delete("Content-Type");
  return new Request(req.url, { method: req.method, headers, body: req.body, duplex: "half" } as RequestInit);
};
const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) });
const quietErrors = () => vi.spyOn(console, "error").mockImplementation(() => {});

async function readSse(res: Response): Promise<Array<{ type: string; n?: number; error?: { code: string; message: string } }>> {
  const text = await res.text();
  return text
    .split("\n\n")
    .filter(Boolean)
    .map((block) => JSON.parse(block.replace(/^data: /, "")));
}

function events(list: StreamEvent[], after?: () => never): AsyncIterable<StreamEvent> {
  return (async function* () {
    for (const e of list) yield e;
    after?.();
  })();
}

describe("route()", () => {
  it("入力を検証し、デフォルト値を埋めてハンドラーに渡す。成功ステータスは契約どおり", async () => {
    const handler = vi.fn(async ({ params, body }) => ({ id: params.thingId, name: body.name, count: body.count }));
    const res = await route(thing, handler)(post({ name: "a" }), ctx({ thingId: "t1" }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: "t1", name: "a", count: 1 });
  });

  it("本文があるAPIは Content-Type: application/json だけを受け付ける（別サイトのフォームからのPOSTを拒む）", async () => {
    const handler = vi.fn(async () => ({ id: "t1", name: "a", count: 1 }));
    const json = JSON.stringify({ name: "a" });
    for (const type of ["text/plain", "text/plain;charset=UTF-8", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x"]) {
      const res = await route(thing, handler)(post(json, type), ctx({ thingId: "t1" }));
      expect(res.status, type).toBe(400);
      expect((await res.json()).error).toMatchObject({ code: "VALIDATION_ERROR", message: "リクエストボディはJSON（Content-Type: application/json）で送ってください。" });
    }
    const missing = await route(thing, handler)(withoutContentType(post(json, null)), ctx({ thingId: "t1" }));
    expect(missing.status).toBe(400);
    expect((await missing.json()).error.code).toBe("VALIDATION_ERROR");
    expect(handler).not.toHaveBeenCalled();

    for (const type of ["application/json", "application/json; charset=utf-8", " Application/JSON ;charset=UTF-8"]) {
      const res = await route(thing, handler)(post(json, type), ctx({ thingId: "t1" }));
      expect(res.status, type).toBe(201);
    }
  });

  it("ボディが契約に合わなければ 400 VALIDATION_ERROR（ハンドラーは呼ばれない）", async () => {
    const handler = vi.fn();
    const res = await route(thing, handler)(post({ name: "" }), ctx({ thingId: "t1" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    expect(handler).not.toHaveBeenCalled();
  });

  it("JSONでないボディは 400", async () => {
    const res = await route(thing, vi.fn())(post("{oops"), ctx({ thingId: "t1" }));
    expect(res.status).toBe(400);
  });

  it("応答が契約に合わなければ 500（契約違反の応答を外に出さない）", async () => {
    const spy = quietErrors();
    // @ts-expect-error 契約に無い形を返す
    const res = await route(thing, async () => ({ id: 1 }))(post({ name: "a" }), ctx({ thingId: "t1" }));
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe("INTERNAL_ERROR");
    spy.mockRestore();
  });

  it("契約に書いたエラーはそのステータスで返す", async () => {
    const res = await route(thing, async () => {
      throw new ApiError("NOT_FOUND", "ありません");
    })(post({ name: "a" }), ctx({ thingId: "t1" }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "NOT_FOUND", message: "ありません" } });
  });

  it("AIのエラーは同じコードに変換する", async () => {
    const res = await route(thing, async () => {
      throw new AiError("AI_UNAVAILABLE", "LM Studioに接続できません");
    })(post({ name: "a" }), ctx({ thingId: "t1" }));
    expect(res.status).toBe(503);
  });

  it("契約に書いていないエラーコードは 500 に置き換える", async () => {
    const spy = quietErrors();
    const res = await route(thing, async () => {
      throw new ApiError("CONFLICT", "契約に無い");
    })(post({ name: "a" }), ctx({ thingId: "t1" }));
    expect(res.status).toBe(500);
    expect((await res.json()).error.details).toEqual({ undeclaredCode: "CONFLICT" });
    spy.mockRestore();
  });
});

describe("streamRoute()", () => {
  it("本文があるストリームのAPIも Content-Type: application/json だけを受け付ける（ストリームを始める前に JSON の 400）", async () => {
    const withBody = { ...stream, body: z.object({ name: z.string() }) };
    const handler = vi.fn(async () => events([{ type: "done" }]));
    const send = (type: string) =>
      new Request("http://localhost/api/streams", { method: "POST", headers: { "Content-Type": type }, body: JSON.stringify({ name: "a" }) });

    const rejected = await streamRoute(withBody, handler)(send("text/plain"));
    expect(rejected.status).toBe(400);
    expect(rejected.headers.get("Content-Type")).toContain("application/json");
    expect((await rejected.json()).error.code).toBe("VALIDATION_ERROR");
    expect(handler).not.toHaveBeenCalled();

    const accepted = await streamRoute(withBody, handler)(send("application/json; charset=utf-8"));
    expect(accepted.status).toBe(200);
    expect(await readSse(accepted)).toEqual([{ type: "done" }]);
  });

  const req = () => new Request("http://localhost/api/streams", { method: "POST" });

  it("イベントを data: 行で順に送り、終端イベントで終わる", async () => {
    const res = await streamRoute(stream, async () => events([{ type: "tick", n: 1 }, { type: "tick", n: 2 }, { type: "done" }]))(req());
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    expect(await readSse(res)).toEqual([{ type: "tick", n: 1 }, { type: "tick", n: 2 }, { type: "done" }]);
  });

  it("終端イベントの後に続くイベントは送らない（生成側も止める）", async () => {
    const after = vi.fn();
    const res = await streamRoute(stream, async () =>
      (async function* (): AsyncGenerator<StreamEvent> {
        try {
          yield { type: "done" };
          yield { type: "tick", n: 99 };
        } finally {
          after();
        }
      })(),
    )(req());
    expect(await readSse(res)).toEqual([{ type: "done" }]);
    expect(after).toHaveBeenCalled();
  });

  it("終端イベントを送らずに終わったら、契約違反として error で閉じる", async () => {
    const spy = quietErrors();
    const res = await streamRoute(stream, async () => events([{ type: "tick", n: 1 }]))(req());
    const got = await readSse(res);
    expect(got[0]).toEqual({ type: "tick", n: 1 });
    expect(got[1].type).toBe("error");
    expect(got[1].error?.code).toBe("INTERNAL_ERROR");
    spy.mockRestore();
  });

  it("ストリーム開始前のエラーはJSONで返す", async () => {
    const res = await streamRoute(stream, async () => {
      throw new ApiError("NOT_FOUND", "ありません");
    })(req());
    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toContain("application/json");
  });

  describe("成功の終端の前に必須のイベント（requiredBeforeSuccess）", () => {
    const ordered = defineEndpoint({
      id: "testOrdered",
      availability: "available",
      player: "none",
      method: "post",
      path: "/api/ordered",
      tag: "Test",
      summary: "test",
      response: {
        kind: "sse",
        status: 200,
        schema: StreamEvent,
        terminalEventTypes: ["done", "error"],
        requiredBeforeSuccess: { success: "done", eventTypes: ["tick"] },
        description: "ok",
      },
      errors: [],
    });

    it("必須のイベントがあれば通常どおり done で終わる", async () => {
      const got = await readSse(await streamRoute(ordered, async () => events([{ type: "tick", n: 1 }, { type: "done" }]))(req()));
      expect(got.map((e) => e.type)).toEqual(["tick", "done"]);
    });

    it("ほかのイベントのあとで必須のイベントが無いまま done になったら、done を送らず INTERNAL_ERROR", async () => {
      const spy = quietErrors();
      const missing = defineEndpoint({
        ...ordered,
        response: { ...ordered.response, requiredBeforeSuccess: { success: "done", eventTypes: ["missing"] } },
      });
      const got = await readSse(await streamRoute(missing, async () => events([{ type: "tick", n: 1 }, { type: "done" }]))(req()));
      expect(got.map((e) => e.type)).toEqual(["tick", "error"]);
      expect(got[1].error?.code).toBe("INTERNAL_ERROR");
      spy.mockRestore();
    });

    it("done だけのストリーム（保存済みの再送）は通す", async () => {
      const got = await readSse(await streamRoute(ordered, async () => events([{ type: "done" }]))(req()));
      expect(got.map((e) => e.type)).toEqual(["done"]);
    });
  });

  it("done がまだ読まれずに残っている間に後始末が失敗しても、done は読める", async () => {
    const spy = quietErrors();
    const iterable: AsyncIterable<StreamEvent> = {
      [Symbol.asyncIterator]() {
        const list: StreamEvent[] = [{ type: "tick", n: 1 }, { type: "done" }];
        return {
          async next() {
            const value = list.shift();
            return value ? { value, done: false } : { value: undefined, done: true };
          },
          async return() {
            throw new Error("後始末に失敗");
          },
        };
      },
    };
    const res = await streamRoute(stream, async () => iterable)(req());
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const first = decoder.decode((await reader.read()).value);
    expect(first).toContain('"tick"');
    // 読まずに待つ間に、ストリームは done を溜めて閉じ、後始末（return）が失敗する
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await reader.read();
    expect(second.done).toBe(false);
    expect(decoder.decode(second.value)).toContain('"done"');
    spy.mockRestore();
  });

  describe("後始末（iterator.return）がその場で例外を投げる・ログ", () => {
    const SECRET = "上流の説明（入力を含みうる）";
    /** list を順に返し、終わったら failure を投げる。return はその場で（Promise を返さずに）例外を投げる */
    const syncThrowingReturn = (list: StreamEvent[], failure?: Error): AsyncIterable<StreamEvent> => ({
      [Symbol.asyncIterator]() {
        return {
          async next() {
            const value = list.shift();
            if (value) return { value, done: false };
            if (failure) throw failure;
            return { value: undefined, done: true };
          },
          return(): Promise<IteratorResult<StreamEvent>> {
            throw new Error("後始末に失敗", { cause: new Error(SECRET) });
          },
        };
      },
    });

    async function readSecondAfterWait(res: Response) {
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      await reader.read();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const second = await reader.read();
      return decoder.decode(second.value);
    }

    it("done のあとで return がその場で例外を投げても、未読の done は読める", async () => {
      const spy = quietErrors();
      const res = await streamRoute(stream, async () => syncThrowingReturn([{ type: "tick", n: 1 }, { type: "done" }]))(req());
      expect(await readSecondAfterWait(res)).toContain('"done"');
      spy.mockRestore();
    });

    it("途中のエラーで終えるときに return がその場で例外を投げても、未読の error は読める", async () => {
      const spy = quietErrors();
      const res = await streamRoute(stream, async () => syncThrowingReturn([{ type: "tick", n: 1 }], new AiError("AI_TIMEOUT", "時間切れ")))(req());
      expect(await readSecondAfterWait(res)).toContain('"AI_TIMEOUT"');
      spy.mockRestore();
    });

    it("後始末の失敗のログには、例外オブジェクト（原因に入力を含みうる）を渡さず、固定のメッセージだけを出す", async () => {
      const spy = quietErrors();
      const res = await streamRoute(stream, async () => syncThrowingReturn([{ type: "tick", n: 1 }, { type: "done" }]))(req());
      await readSecondAfterWait(res);
      const args = spy.mock.calls.flat();
      expect(args.length).toBeGreaterThan(0);
      for (const arg of args) {
        expect(arg).not.toBeInstanceOf(Error);
        expect(String(arg)).not.toContain(SECRET);
      }
      spy.mockRestore();
    });
  });

  it("途中のエラーで終えるときも、未読の error イベントは後始末の失敗で失われない", async () => {
    const spy = quietErrors();
    const iterable: AsyncIterable<StreamEvent> = {
      [Symbol.asyncIterator]() {
        let calls = 0;
        return {
          async next() {
            calls++;
            if (calls === 1) return { value: { type: "tick", n: 1 } as StreamEvent, done: false };
            throw new AiError("AI_TIMEOUT", "時間切れ");
          },
          async return() {
            throw new Error("後始末に失敗");
          },
        };
      },
    };
    const res = await streamRoute(stream, async () => iterable)(req());
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    await reader.read();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await reader.read();
    expect(decoder.decode(second.value)).toContain('"AI_TIMEOUT"');
    spy.mockRestore();
  });

  it("終端イベントのあとの後始末（iterator.return）が失敗しても、送った done は失われない", async () => {
    const spy = quietErrors();
    const iterable: AsyncIterable<StreamEvent> = {
      [Symbol.asyncIterator]() {
        const list: StreamEvent[] = [{ type: "tick", n: 1 }, { type: "done" }];
        return {
          async next() {
            const value = list.shift();
            return value ? { value, done: false } : { value: undefined, done: true };
          },
          async return() {
            throw new Error("後始末に失敗");
          },
        };
      },
    };
    const got = await readSse(await streamRoute(stream, async () => iterable)(req()));
    expect(got.map((e) => e.type)).toEqual(["tick", "done"]);
    spy.mockRestore();
  });

  it("ストリーム途中のエラーは error イベントを送って終わる", async () => {
    const res = await streamRoute(stream, async () =>
      events([{ type: "tick", n: 1 }], () => {
        throw new AiError("AI_TIMEOUT", "時間切れ");
      }),
    )(req());
    expect(await readSse(res)).toEqual([
      { type: "tick", n: 1 },
      { type: "error", error: { code: "AI_TIMEOUT", message: "時間切れ" } },
    ]);
  });

  it("契約に合わないイベントは送らず error にする", async () => {
    const spy = quietErrors();
    const bad = (async function* () {
      yield { type: "unknown" };
    })() as unknown as AsyncIterable<StreamEvent>;
    const got = await readSse(await streamRoute(stream, async () => bad)(req()));
    expect(got).toHaveLength(1);
    expect(got[0].error?.code).toBe("INTERNAL_ERROR");
    spy.mockRestore();
  });

  describe("ストリームを始める前にだけ返すコード（preStreamOnlyErrors）", () => {
    const resend = defineEndpoint({
      id: "testResend",
      availability: "available",
      player: "none",
      method: "post",
      path: "/api/resend",
      tag: "Test",
      summary: "test",
      response: {
        kind: "sse",
        status: 200,
        schema: StreamEvent,
        terminalEventTypes: ["done", "error"],
        preStreamOnlyErrors: ["REQUEST_IN_PROGRESS"],
        description: "ok",
      },
      errors: ["REQUEST_IN_PROGRESS", "AI_TIMEOUT"],
    });

    it("開始前なら 409 のJSONで返す", async () => {
      const res = await streamRoute(resend, async () => {
        throw new ApiError("REQUEST_IN_PROGRESS", "処理中です");
      })(req());
      expect(res.status).toBe(409);
      expect((await res.json()).error.code).toBe("REQUEST_IN_PROGRESS");
    });

    it("ストリームの途中で投げても error イベントにはせず INTERNAL_ERROR にする", async () => {
      const spy = quietErrors();
      const res = await streamRoute(resend, async () =>
        events([{ type: "tick", n: 1 }], () => {
          throw new ApiError("REQUEST_IN_PROGRESS", "処理中です");
        }),
      )(req());
      const got = await readSse(res);
      expect(got.at(-1)?.error?.code).toBe("INTERNAL_ERROR");
      spy.mockRestore();
    });

    it("ハンドラーが error イベントとして送っても INTERNAL_ERROR にする", async () => {
      const spy = quietErrors();
      const got = await readSse(
        await streamRoute(resend, async () => events([{ type: "error", error: { code: "REQUEST_IN_PROGRESS", message: "x" } }]))(req()),
      );
      expect(got[0].error?.code).toBe("INTERNAL_ERROR");
      spy.mockRestore();
    });
  });

  it("ハンドラーが送る error イベントも、契約に無いコードなら INTERNAL_ERROR にする", async () => {
    const spy = quietErrors();
    const got = await readSse(
      await streamRoute(stream, async () => events([{ type: "error", error: { code: "CONFLICT", message: "x" } }]))(req()),
    );
    expect(got).toHaveLength(1);
    expect(got[0].error?.code).toBe("INTERNAL_ERROR");
    spy.mockRestore();
  });
});

describe("同意が要るAPI（契約の consent: \"required\"）", () => {
  const consented = defineEndpoint({ ...thing, id: "testConsented", consent: "required" });
  const consentedStream = defineEndpoint({ ...stream, id: "testConsentedStream", consent: "required" });
  const withConsent = (req: Request, value: string | null) => {
    const headers = new Headers(req.headers);
    if (value !== null) headers.set(CONSENT_HEADER, value);
    return new Request(req.url, { method: req.method, headers, body: req.body, duplex: "half" } as RequestInit);
  };
  const current = () => consentVersion(aiProvider());

  it("同意の版が無い・今の送り先と違えば、ハンドラーを呼ばずに 428 CONSENT_REQUIRED", async () => {
    const handler = vi.fn(async () => ({ id: "x", name: "a", count: 1 }));
    const POST = route(consented, handler);
    for (const value of [null, "consent-v2:some-other-provider"]) {
      const res = await POST(withConsent(post({ name: "a" }), value), ctx({ thingId: "t1" }));
      expect(res.status).toBe(428);
      expect((await res.json()).error.code).toBe("CONSENT_REQUIRED");
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it("今の送り先の版に同意していれば、ハンドラーを呼ぶ", async () => {
    const POST = route(consented, async ({ body }) => ({ id: "x", ...body }));
    const res = await POST(withConsent(post({ name: "a" }), current()), ctx({ thingId: "t1" }));
    expect(res.status).toBe(201);
  });

  it("同意の要らないAPIは、ヘッダーが無くても呼ぶ", async () => {
    const POST = route(thing, async ({ body }) => ({ id: "x", ...body }));
    expect((await POST(post({ name: "a" }), ctx({ thingId: "t1" }))).status).toBe(201);
  });

  it("ストリームでは、始める前に JSON の 428 で返す（ハンドラーを呼ばない）", async () => {
    const handler = vi.fn(async () => events([{ type: "done" }]));
    const POST = streamRoute(consentedStream, handler);
    const res = await POST(new Request("http://localhost/api/streams", { method: "POST" }));
    expect(res.status).toBe(428);
    expect((await res.json()).error.code).toBe("CONSENT_REQUIRED");
    expect(handler).not.toHaveBeenCalled();
    const ok = await POST(new Request("http://localhost/api/streams", { method: "POST", headers: { [CONSENT_HEADER]: current() } }));
    expect(ok.status).toBe(200);
  });
});
