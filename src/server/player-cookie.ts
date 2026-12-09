/**
 * プレイヤー識別Cookieの名前（OpenAPIの securitySchemes と同じ。テストで一致を確かめる）。
 * next/headers などを読み込まないファイルに置く（テストの道具が、next/headers の置き換えを通して循環しないように）
 */
export const PLAYER_COOKIE = "wl_player";
