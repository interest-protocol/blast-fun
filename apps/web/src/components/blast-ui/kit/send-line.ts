/** What stands above a send button: what leaves and the whole address it goes to, or why the last send failed. */
export type SendLineText = Readonly<{
  text: string;
  /** Never shortened: the trader checks it here before the money leaves. */
  address: string | null;
  err: boolean;
}>;

/** Nothing to check yet. The line keeps its room, so the button does not move when there is. */
export const NO_SEND_LINE: SendLineText = { text: "", address: null, err: false };

/** "Send 2 SUI ($6.40) to pal.sui", then the address itself. `usd` and `name` are null where there is none. */
export function sendLine({ amount, usd, name, address }: Readonly<{ amount: string; usd: string | null; name: string | null; address: string }>): SendLineText {
  return { text: `Send ${amount}${usd === null ? "" : ` (${usd})`} to${name === null ? "" : ` ${name}`}`, address, err: false };
}
