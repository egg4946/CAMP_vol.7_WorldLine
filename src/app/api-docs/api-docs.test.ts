import { describe, expect, it } from "vitest";
import { serializeOpenApiDocument } from "@/contracts/openapi";
import { GET as getAsset } from "./[asset]/route";
import { GET as getPage } from "./route";

const asset = (name: string) => getAsset(new Request(`http://localhost/api-docs/${name}`), { params: Promise.resolve({ asset: name }) });

describe("/api-docs", () => {
  it("Swagger UI のページを返す", async () => {
    const res = getPage();
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(await res.text()).toContain("/api-docs/openapi.json");
  });

  it("openapi.json は docs/openapi.json と同じ内容", async () => {
    const res = await asset("openapi.json");
    expect(`${JSON.stringify(await res.json(), null, 2)}\n`).toBe(serializeOpenApiDocument());
  });

  it("許可した静的ファイルだけを返す", async () => {
    const res = await asset("swagger-ui.css");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/css");
  });

  it("許可していない名前は 404（プロトタイプのキーやパスの細工も）", async () => {
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty", "index.html", "../package.json", "swagger-ui.js"]) {
      expect((await asset(name)).status, name).toBe(404);
    }
  });
});
