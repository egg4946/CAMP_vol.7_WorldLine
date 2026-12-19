/**
 * 送る前に、同意の送り先（getHealth）を確かめられなかった。本来のリクエストは送っていない
 * （作成のAPIでも「作成できたか分からない」にしない。reason は問い合わせの失敗そのもの）
 */
export class ConsentCheckError extends Error {
  constructor(readonly reason: unknown) {
    super("AIの送り先を確かめられませんでした。");
    this.name = "ConsentCheckError";
  }
}
