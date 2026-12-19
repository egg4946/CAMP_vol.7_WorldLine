/**
 * 文字列を先頭から length 文字（JavaScript の文字数＝契約の上限と同じ数え方）までにする。
 * 絵文字などの途中で切れたら、その半端な1文字は落とす（そのまま保存すると「�」に化けるか、jsonb に保存できない）
 */
export function cutText(text: string, length: number): string {
  return text.slice(0, length).replace(/[\uD800-\uDBFF]$/, "");
}
