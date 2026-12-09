/** 自動の送り直しの直前に、同意の記録が無かった（待っている間に消されたなど）。送らずに止める */
export class ConsentMissingError extends Error {
  constructor() {
    super("続けるには、もう一度同意が必要です。");
    this.name = "ConsentMissingError";
  }
}
