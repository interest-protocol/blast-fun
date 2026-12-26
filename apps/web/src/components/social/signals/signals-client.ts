import { SIGNAL_LIST_PARAMETER, SOCIAL_SIGNALS_PATH, type SignalList, type SocialSignals } from "@blast/core/web/contracts/signals.ts";
import { socialSignalsWireSchema } from "@blast/core/web/contracts/signals-wire.ts";
import { callSocialApi, type ApiResult, type SocialApiOptions } from "../social-api.ts";

/** Weeks of nothing but trades under a dollar are read past when the page opens, up to this many. */
const EMPTY_PAGES = 4;

const isEmpty = ({ trades, bonding, presales, payouts, moves }: SocialSignals) =>
  !(trades.length || bonding.length || presales.length || payouts.length || moves.length);

/** The viewer's signals of one week, newest first. With `list` it is the next week that has a row for that list. */
export async function fetchSignals(options: SocialApiOptions, cursor: string | null = null, list: SignalList | null = null): Promise<ApiResult<SocialSignals>> {
  const query = new URLSearchParams({ ...(cursor && { cursor }), ...(list && { [SIGNAL_LIST_PARAMETER]: list }) });
  return callSocialApi(options, query.size ? `${SOCIAL_SIGNALS_PATH}?${query}` : SOCIAL_SIGNALS_PATH, { method: "GET" }, socialSignalsWireSchema);
}

/** This week's signals. After a week with nothing to show, the next one that has any: an empty page would say nobody did anything. */
export async function fetchLatestSignals(options: SocialApiOptions): Promise<ApiResult<SocialSignals>> {
  const first = await fetchSignals(options);
  let last = first;
  for (let page = 1; page < EMPTY_PAGES; page++) {
    if (last.status !== "ok" || !last.body.next_cursor || !isEmpty(last.body)) break;
    last = await fetchSignals(options, last.body.next_cursor);
  }
  if (first.status !== "ok" || last.status !== "ok") return last;
  // What arrived last is on the first page, whichever one is shown.
  return { ...last, body: { ...last.body, read_through: first.body.read_through } };
}
