# API契約

## 正本はどれか

**`src/contracts/endpoints.ts`（と `schemas.ts`・`errors.ts`）が唯一の正本。**
OpenAPI（`docs/openapi.json`）とSwagger UI（`/api-docs`）は、そこから自動生成したもの。

```
src/contracts（zod） ──生成──▶ docs/openapi.json ──表示──▶ /api-docs（Swagger UI）
        │
        ├──▶ サーバー：route()/streamRoute() が入力と出力を検証
        └──▶ 画面　　：callApi()/streamApi() がURL・型・応答を検証
```

この仕組みで、次のずれを機械的に止める。

| ずれ | 止める仕組み |
|---|---|
| 契約を変えたのにOpenAPIが古い | `npm test` と CI の `npm run openapi:check` が失敗する |
| 契約に無いAPIを作った / パスやメソッドが違う | `npm test`（route.ts を走査して照合）が失敗する |
| サーバーが契約と違う形を返した | 実行時に 500 INTERNAL_ERROR になる（外に出さない） |
| 契約に無いエラーコードを返した | 実行時に 500 INTERNAL_ERROR になる |
| 画面が契約と違う形を送った | 送る前に例外になる |
| 型の不一致 | `npm run typecheck` が失敗する |

## 変更の手順

1. `src/contracts/` を変更する（**最初に契約**。実装から先に書かない）
2. `npm run openapi` で `docs/openapi.json` を再生成する
3. サーバー：`src/app/api/<path>/route.ts` を `route(endpoints.xxx, ...)` で実装する
4. 画面：`callApi(endpoints.xxx, ...)` で呼ぶ
5. `npm run typecheck && npm run lint && npm test`
6. 契約を変えたPRは、相手にレビューを依頼する（両者に影響するため）

実装の進み具合は `npm run contract:status` で確認できる。

## エンドポイント一覧

詳細（項目・型・例）は Swagger UI（`npm run dev` → http://127.0.0.1:3000/api-docs）を見る。

| 画面の流れ | メソッド | パス | id |
|---|---|---|---|
| 接続確認 | GET | /api/system/health | getHealth |
| ①プロフィール入力 | POST | /api/personas | createPersona |
| 　（再訪時） | GET | /api/personas/current | getCurrentPersona |
| 　プロフィール修正 | PATCH | /api/personas/{personaId} | updatePersona |
| ②「AIが理解したあなた」 | POST | /api/personas/{personaId}/inferences | inferPersonaFacts |
| 　合っている・違う・修正 | PATCH | /api/personas/{personaId}/facts/{factId} | updatePersonaFact |
| 　項目を追加 | POST | /api/personas/{personaId}/facts | createPersonaFact |
| ③起こす出来事を入力 → ルールと質問の提案 | POST | /api/world-setups | createWorldSetup |
| ④ルール確定・質問に回答 → 世界線を作成 | POST | /api/worlds | createWorld |
| 世界線の一覧 | GET | /api/worlds | listWorlds |
| 世界線マップ（分岐の木） | GET | /api/worlds/{worldId} | getWorld |
| ⑤ターンを表示 | GET | /api/worlds/{worldId}/nodes/{nodeId} | getWorldNode |
| ⑥行動を選んで進める（ストリーミング） | POST | /api/worlds/{worldId}/nodes/{nodeId}/advance | advanceWorldNode |

## 共通の決まり

- **プレイヤーの識別**：Cookie `wl_player`（HttpOnly）。最初の `createPersona` で発行する。他のプレイヤーのリソースは `NOT_FOUND`
- **エラーの形**：`{ "error": { "code": "NOT_FOUND", "message": "…", "details": … } }`。画面は `code` で分岐し、`message` はそのまま表示してよい
- **日時**：ISO 8601の文字列
- **ID**：文字列（中身の形式に依存しない）

| code | HTTP | 意味 |
|---|---|---|
| VALIDATION_ERROR | 400 | リクエストが契約に合わない |
| NOT_FOUND | 404 | 存在しない／他人のもの |
| CONFLICT | 409 | 今の状態では実行できない（存在しない選択肢など） |
| AI_BUSY | 429 | AIが混雑している（少し待って再試行） |
| INTERNAL_ERROR | 500 | サーバー内部のエラー |
| AI_INVALID_OUTPUT | 502 | AIの出力を検証できなかった（再試行） |
| AI_UNAVAILABLE | 503 | LM Studioにつながらない |
| AI_TIMEOUT | 504 | AIの処理が時間切れ |

## ストリーミング（advanceWorldNode）

`text/event-stream`。各イベントの `data:` 行が `TurnStreamEvent` のJSON。

```
queued（待ちがあるときだけ）→ simulating → event_selected → narrative_delta × n → done
```

- 失敗したら `error` が届いて終わる（`done` は来ない）
- リクエストの検証や存在確認の失敗は、ストリームを始めずに通常のJSONエラーで返る
- 画面では `streamApi()` を使えば、1件ずつ検証済みのイベントとして受け取れる

```ts
for await (const event of streamApi(endpoints.advanceWorldNode, { params: { worldId, nodeId }, body: { action } })) {
  if (event.type === "narrative_delta") setText((t) => t + event.text);
  if (event.type === "done") setNode(event.node);
}
```

## AI出力の契約

LLMに出力させるJSONの形は `src/contracts/ai.ts`（とイベント候補の `SimulationOutput`）が正本。
AIを呼ぶ処理は `src/server/ai/port.ts` の `WorldLineAi` だけを経由する。`AI_PROVIDER=mock` にすると、同じ契約を満たす固定データが返る。
