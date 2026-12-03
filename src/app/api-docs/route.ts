/**
 * Swagger UI（/api-docs）。契約から生成したOpenAPIをそのまま表示する。
 * APIではないので src/app/api の外に置いている（契約の対象外）。
 */
const html = `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>WorldLine API</title>
  <link rel="stylesheet" href="/api-docs/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="/api-docs/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({ url: "/api-docs/openapi.json", dom_id: "#swagger-ui", deepLinking: true });
  </script>
</body>
</html>`;

export function GET(): Response {
  return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}
