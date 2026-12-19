# API契約

## 正本はどれか

**`src/contracts/`（`endpoints.ts`・`schemas.ts`・`errors.ts`・`ai.ts`）が唯一の正本。**
OpenAPI（`docs/openapi.json`）とSwagger UI（`/api-docs`）は、そこから自動生成したもの（手で編集しない）。

```
src/contracts（zod） ──生成──▶ docs/openapi.json ──表示──▶ /api-docs（Swagger UI）
        │
        ├──▶ サーバー：route()/streamRoute() が入力・出力・エラーコードを検証
        └──▶ 画面　　：callApi()/streamApi() が入力・ステータス・エラーコード・応答を検証
```

## 何が保証されているか（と、されていないこと）

### テスト・CIで止める（`npm test` / CI）

| ずれ | 止める仕組み |
|---|---|
| 契約を変えたのにOpenAPIが古い | `npm test` と CI の `npm run openapi:check` |
| 契約に無いAPI・パスやメソッドの違い・`route()` を使わない書き方 | `npm test`：`src/app` の全 `route.*` をTypeScriptの構文解析で読み、契約と照合する（再エクスポート・`export *`・ルートグループ・catch-all・`.js` も検出） |
| 実装済みなのに `planned` のまま / `available` なのに実装が無い | `npm test` |
| AIの出力（選択肢のIDなど）がAPIの入力として使えない | `npm test`（IDの制約はドメインとAPIで共通） |
| モックが上限いっぱいの入力で契約違反を返す | `npm test` |
| 型の不一致 | `npm run typecheck` |

### 実行時に止める（APIが動いているとき）

| ずれ | どうなるか |
|---|---|
| リクエストが契約に合わない | サーバー：400 VALIDATION_ERROR。画面：送る前に `INVALID_REQUEST` |
| サーバーの応答・イベントが契約に合わない | サーバー：500 / `error` イベントに置き換える（外に出さない） |
| そのエンドポイントの契約に無いエラーコード（JSONのエラー応答・ストリームの `error` イベントの両方） | サーバー：500 に置き換える。画面：`INVALID_RESPONSE` |
| 成功ステータスやContent-Type（メディアタイプの完全一致。`charset` などの付加は可）が契約と違う、コードとステータスが食い違う | 画面：`INVALID_RESPONSE` |
| ストリームが `done` / `error` の前に切れた | 画面：`STREAM_INTERRUPTED`。サーバーは終端イベント無しで終わらせない |

### 保証していないこと

- **`planned` のAPIは呼び出せない**（404）。Swagger UIでは summary に【未実装】と表示される。今どれが使えるかは `npm run contract:status`
- 業務APIとDBの統合（所有者の分離、Cookieの発行など）は、各APIを実装するときにテストを書く。契約に書いてあるだけでは保証されない
- `/api/system/health` は「接続とモデルのロード状態」だけを見る。実際に生成できるかは `npm run try:simulation` で確かめる
- `.trim()` などの正規化はOpenAPIには表れない（説明文に記載）

## 変更の手順

1. `src/contracts/` を変更する（**最初に契約**。実装から先に書かない）
2. `npm run openapi` で `docs/openapi.json` を再生成する
3. サーバー：`src/app/api/<path>/route.ts` を `export const POST = route(endpoints.xxx, ...)` の形で実装し、**同じPRで `availability` を `"available"` にする**
4. 画面：`callApi(endpoints.xxx, ...)` / `streamApi(endpoints.xxx, ...)` で呼ぶ
5. `npm run typecheck && npm run lint && npm test`
6. 契約を変えたPRは、相手にレビューを依頼する（両者に影響するため）

## エンドポイント一覧

詳細（項目・型・例）は Swagger UI（`npm run dev` → http://127.0.0.1:3000/api-docs）。状態は `npm run contract:status`。

| 画面の流れ | メソッド | パス | id | Cookie |
|---|---|---|---|---|
| 接続確認 | GET | /api/system/health | getHealth | 不要 |
| ①プロフィール入力 | POST | /api/personas | createPersona | **発行** |
| 　（再訪時） | GET | /api/personas/current | getCurrentPersona | 必要 |
| 　プロフィール修正 | PATCH | /api/personas/{personaId} | updatePersona | 必要 |
| ②「AIが理解したあなた」 | POST | /api/personas/{personaId}/inferences | inferPersonaFacts | 必要 |
| 　合っている・違う・修正 | PATCH | /api/personas/{personaId}/facts/{factId} | updatePersonaFact | 必要 |
| 　項目を追加 | POST | /api/personas/{personaId}/facts | createPersonaFact | 必要 |
| ③起こす出来事を入力 → ルールと質問の提案 | POST | /api/world-setups | createWorldSetup | 必要 |
| ④ルール確定・質問に回答 → 世界線を作成 | POST | /api/worlds | createWorld | 必要 |
| 世界線の一覧 | GET | /api/worlds | listWorlds | 必要 |
| 世界線マップ（分岐の木） | GET | /api/worlds/{worldId} | getWorld | 必要 |
| ⑤ターンを表示 | GET | /api/worlds/{worldId}/nodes/{nodeId} | getWorldNode | 必要 |
| ⑥行動を選んで進める（ストリーミング） | POST | /api/worlds/{worldId}/nodes/{nodeId}/advance | advanceWorldNode | 必要 |

どれが `available`（実装済み）かは `npm run contract:status` で見る（Swagger UI でも、未実装は summary に【未実装】と出る）。

## 共通の決まり

- **プレイヤーの識別**：Cookie `wl_player`（HttpOnly、同一オリジン）。`createPersona` だけが、持っていなければ発行する（`Set-Cookie`）。
  Cookieが必要なAPIで、Cookieが無い・不正な場合は「リソースを1つも持たないプレイヤー」として扱う（個別の取得・操作は `NOT_FOUND`、一覧は空）。他のプレイヤーのリソースも `NOT_FOUND`
- **エラーの形**：`{ "error": { "code": "NOT_FOUND", "message": "…", "details": … } }`。画面は `code` で分岐し、`message` はそのまま表示してよい。
  返しうる `code` はエンドポイントごとに決まっている（Swagger の各ステータスに列挙）
- **人物像の項目の操作**（`updatePersonaFact`）：`{ "action": "confirm" }` / `{ "action": "reject" }` / `{ "action": "edit", "content": "…" }` のどれか1つ
- **プロフィールの変更**（`updatePersona`）：変更する項目だけを送る（1つ以上）
- **世界線を作るときの回答**（`createWorld` の `answers`）：人物像の項目（区分 `value`・内容「質問：回答」・本人の入力・確認済み）として保存する。質問は80文字・回答は100文字までに切り詰める（項目の修正の上限200文字に収めるため。絵文字などの途中で切れたら、その1文字は落とす）。同じ内容の確認済みの項目があれば足さない。同じ内容の未確認の項目（AIの推測）があれば、それを本人の入力・確認済みにする。送る前から否定していた項目と同じなら、あらためて確認済みで足す。AIには切り詰める前の回答の全文を渡す
- **世界線を作っている間に項目が否定・修正されたとき**（`createWorld`・`advanceWorldNode`）：AIに渡した項目（回答と同じ内容の項目を含む）を、生成を待つ間に本人が否定するか修正して内容が変わっていたら、生成結果を捨てて何も保存せず `AI_INVALID_OUTPUT` を返す（否定・修正した人物像を物語に使わないため。ターンではストリームの `error` イベント）。「合っている」にしただけなら作り直させない。作り直せば、今の内容で作る
- **AIに送ることへの同意**：本人の入力か人物像をAIに送るAPI（契約の `consent: "required"`。Swagger ではヘッダー `x-worldline-consent` が必須の操作）は、本人が同意した送り先の版（例：`consent-v2:openai`）をヘッダー `x-worldline-consent` で送る。サーバーは処理の前に今の送り先（`AI_PROVIDER`）の版と照らし合わせ、無い・違うなら何もせずに `428 CONSENT_REQUIRED` を返す（同意のダイアログを開いている間に送り先が変わった場合などに、同意していない送り先へ送らないため）。画面は `callApi` / `streamApi` が、記録した同意の版を自動で付ける
- **ゲームの開始日時**：世界線を作った日（日本時間）の朝9時
- **世界線とターンの並び**：一覧（`listWorlds`）は更新が新しい順（同じなら作った日時・IDの新しい順）。`latestNodeId` は最後に作られたターン（ターン番号ではなく作った日時で決める。古いターンから分岐したら、その分岐）。分岐の木（`getWorld` の `nodes`）はターンの昇順で、同じターン番号なら作った順
- **未知の項目**：リクエストの最上位と、身近な人（`people`）・行動（`action`）の要素は、未知の項目があれば `VALIDATION_ERROR`。それ以外の入れ子（`storyPreference`・`rules`・`answers` の要素）は、未知の項目を取り除いて受け付ける
- **身近な人**（`people`）：呼び名で登録する（実名は書かない）。更新では送った一覧で置き換える（省略＝変えない、`[]`＝全員消す、既存の人は `id` を付ける、同じ `id` を2回送ったら `VALIDATION_ERROR`、その人物像に無い `id` は `CONFLICT`）。登録の変更は、作成済みの世界線には反映しない
- **ターンを進める**（`advanceWorldNode`）：`requestId`（画面が作るUUID）を必ず送る。下の「再送と分岐」を参照
- **ターンが返す状態**（`WorldNode.state`）：公開用の `PublicWorldState`。プレイヤーは観測者として描写された場面はすべて見られるが、内部の材料（伏線・事実の一覧・登場人物の知識・目的・記憶）は返さない
- **日時**：ISO 8601の文字列。**ID**：1〜100文字の文字列（AIが作った選択肢のIDも、そのまま `choiceId` に使える）
- **文字列の入力**：前後の空白を取り除いてから長さを検証する
- **本文の形式**：本文のあるAPIは `Content-Type: application/json`（`; charset=utf-8` などの付加は可）だけを受け付ける。ほかの形式や Content-Type なしは `400 VALIDATION_ERROR`（別サイトのフォームからのPOSTを拒むため）
- **別サイトからの操作**：本文のあるAPIは上の Content-Type の検査で、本文の無いPOST（`inferPersonaFacts`）は Cookie の `SameSite=Lax`（別サイトからのPOSTには `wl_player` が付かず、`NOT_FOUND` になる）で防いでいる。同じサイトの別オリジン（同じホストの別ポート・サブドメイン）からのPOSTは防げない
- **クエリパラメータ**：単一の値（文字列・数値・真偽値）だけ。配列は使わない（必要になったら表現を決めてから）

| code | HTTP | 意味 |
|---|---|---|
| VALIDATION_ERROR | 400 | リクエストが契約に合わない |
| NOT_FOUND | 404 | 存在しない／他人のもの |
| CONFLICT | 409 | 今の状態では実行できない（存在しない選択肢、同じ `requestId` で内容が違う など）。再試行しても直らない |
| REQUEST_IN_PROGRESS | 409 | 同じ `requestId` の処理が進行中（`advanceWorldNode` だけ）。数秒待って同じ `requestId` で再試行してよい |
| CONSENT_REQUIRED | 428 | 同意した送り先の版（`x-worldline-consent`）が無い、または今のAIの送り先と違う。何も処理していない。今の送り先の説明で同意し直してから送り直す |
| AI_BUSY | 429 | AIが混雑している、またはGroqの利用上限（少し待って再試行） |
| INTERNAL_ERROR | 500 | サーバー内部のエラー |
| AI_INVALID_OUTPUT | 502 | AIの出力を検証できなかった（再試行） |
| AI_UNAVAILABLE | 503 | LLMにつながらない／認証に失敗した／生成に失敗した |
| AI_TIMEOUT | 504 | AIの処理が時間切れ（待ち時間も含む） |

画面側（`ApiClientError`）では、上に加えて次のコードがある：`INVALID_REQUEST`（送る前の検証で失敗）/ `INVALID_RESPONSE`（応答が契約に合わない）/ `NETWORK_ERROR`（接続できない・JSONの本文を読んでいる途中の通信エラー）/ `STREAM_INTERRUPTED`（ストリームが `done` / `error` の前に切れた。読み取りの失敗を含む）。
画面が自分で中断した（`AbortSignal`）場合は、`ApiClientError` ではなく中断（`AbortError`）がそのまま投げられる。ヘッダーだけで契約違反と分かる応答（Content-Type が違う など）は、本文を待たずに `INVALID_RESPONSE` になる。

## ストリーミング（advanceWorldNode）

`text/event-stream`。本文は `data: <JSON>` と空行の繰り返しで、**本文全体は1つのJSONではない**。各 `data:` 行のJSONが `TurnStreamEvent`（OpenAPIでは `x-sse-data-schema` で参照）。

```
queued（待ちがあるときだけ）→ simulating → action_resolved → event_selected（世界の出来事が起きたときだけ）→ narrative_delta × n → done
```

- ストリームは **必ず `done` か `error` で終わる**。どちらも来ずに切れたら、通信が途切れたものとして扱う（`streamApi()` は `STREAM_INTERRUPTED` を投げる）
- リクエストの検証や存在確認の失敗（`VALIDATION_ERROR`・`NOT_FOUND`・`CONFLICT`・`REQUEST_IN_PROGRESS`・`CONSENT_REQUIRED`）は、ストリームを始めずに通常のJSONエラーで返る。**ストリームの途中の `error` イベントは、AIのエラー（`AI_BUSY` など）と `INTERNAL_ERROR` だけ**（それ以外のコードが届いたら、画面は `INVALID_RESPONSE`）
- サーバーは、クライアントが切断したらAIの処理も止める（ハンドラーは `request.signal` を `WorldLineAi` に渡す）
- 今のサーバーは `queued` を送らない（AIの待ち行列は、AIを呼ぶたびにサーバーの中で待つだけで、その待ちはAIの制限時間に含まれる）。画面は `queued` が来なくても動くようにしておく
- `action_resolved` の成否（`success` / `partial` / `failure`）は、プログラムが数値から抽選で決めたもの（例外：世界のルールに反する自由入力は、抽選せずに `failure`）。保存されたターンでも、出来事の履歴（`eventHistory[].outcome`）から読み取れる
- 途中のイベントは `done` が届くまで未確定として表示する（サーバーはターンを保存してから `done` を送る）
- 通常のターンでは、`done` の前に必ず `action_resolved` が届く。届かないまま `done` になったら、サーバーは `done` を送らず `INTERNAL_ERROR` にし、画面は `INVALID_RESPONSE` にする（保存済みの再送の、`done` だけのストリームは例外）

### 再送と分岐（`requestId`）

照合のキーは **「世界線・進める元のターン・`requestId`」の組**。「内容が同じ」とは、`action` と `timeSkip` が同じこと（`timeSkip` の省略は `"day"` と同じとみなす）。`REQUEST_IN_PROGRESS` と `CONFLICT` は、ストリームを始める前の409だけで返る。

| 状況 | 返るもの | 画面の動き |
|---|---|---|
| 処理中 | `REQUEST_IN_PROGRESS`（409。ストリームを始める前のJSON） | 数秒待って同じ `requestId` で送り直す |
| 保存済み、かつ内容も同じ（保存直後に切れて再送した、など） | **`done` だけ** のストリーム（既存のターン） | そのまま表示する |
| 保存済みで、内容が違う | `CONFLICT`（409） | 新しい `requestId` で改めて行動を選ばせる |
| 失敗（`error` イベント）・切断で保存されなかった | （記録なし） | 同じ `requestId` で再試行してよい |
| 同じ親ターンから、新しい `requestId` で進める | 新しい子ターン | 意図的な分岐 |

処理中の記録は、ターンを保存するとき（成功）か失敗・切断のときに消す。サーバーが異常終了して記録が残った場合は、30分たつと次の同じリクエストで消して新しく処理する（それまでは `REQUEST_IN_PROGRESS`）。

ターンを生成している間に、AIに渡した人物像の項目を本人が否定したら（別のタブでの「違う」など）、生成結果を捨てて何も保存せず、`error` イベント（`AI_INVALID_OUTPUT`）で終える（`createWorld` と同じく、否定した人物像を物語に使わないため）。同じ `requestId` で送り直せば、その項目を使わずに作り直す。

```ts
try {
  const requestId = crypto.randomUUID(); // 再送するときは同じ値を使う
  for await (const event of streamApi(endpoints.advanceWorldNode, { params: { worldId, nodeId }, body: { requestId, action } })) {
    if (event.type === "action_resolved") showOutcome(event.action.level);
    if (event.type === "narrative_delta") setText((t) => t + event.text);
    if (event.type === "done") setNode(event.node);
    if (event.type === "error") showError(event.error.message);
  }
} catch (e) {
  // ApiClientError（STREAM_INTERRUPTED / NETWORK_ERROR / 開始前のエラーなど）
}
```

## AI出力の契約

LLMに出力させるJSONの形は `src/contracts/ai.ts`（とイベント候補の `SimulationOutput`）が正本。
ターンの仕組み（行動の結果・時間・世界の出来事）のAIの役割と、プログラムが決めることの分担は、[設計書](superpowers/specs/2026-12-03-action-driven-turn-design.md) に従う。
AIを呼ぶ処理は `src/server/ai/port.ts` の `WorldLineAi` だけを経由する。`AI_PROVIDER=mock` にすると、同じ契約を満たす固定データが返る。
AIの制限時間は、待ち行列に入った時点から数える（待ち・モデルの取得・生成のすべてを含む）。作り直すのは出力の形が不正だったときだけ。
