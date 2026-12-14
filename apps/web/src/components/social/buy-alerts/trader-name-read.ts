import { ACTIVITY_ID_PATTERN, tradeTraderPath, tradeTraderWithReturnSchema, traderProfileSchema, type TraderProfile, type TradeTraderWithReturn } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";

/**
 * The ask itself is wrong, so asking again would only repeat the answer: a malformed cursor (400).
 * Every other refusal — a rate limit, a gate challenge, a timeout — is the server being busy or
 * unwell, which is a failure to hold off from and try again.
 */
const REFUSED = new Set([400]);

export class TraderNameRefused extends Error {}

/**
 * The reader has no row at that cursor — `404 not_found`, never cached. For the cursors the tape asks
 * about it means "not yet", not "no": every one comes from an activity hint, so the row exists and the
 * live hint has merely outrun the replica. Worth exactly one more ask (`tape-names.ts`). It is the
 * board that keeps the promise, by asking only about an indexed fill (`use-home-board.ts`): a venue
 * swap's cursor has no activity row and never will, so asking about one would retry for ever.
 * A row that exists but names nobody is a `null` answer instead, and that one is settled.
 */
export class TraderNameMissing extends Error {}

/**
 * Who made one trade, or `null` when nothing names them.
 *
 * One trade per URL, so every tab watching that fill asks the very same URL and the answer is shared
 * for 10 s at the edge: the origin reads a fill once per region however many tabs are open
 * (`contracts/trader-profiles.ts`). The trade carries its own actor and time, so no wallet address
 * rides in the path and no clock has to be agreed. The answer is nobody's in particular — the naming
 * rule is the same for every viewer — so although `gatedFetch` sends the site's own cookies, nothing
 * in the answer depends on them and the edge does not key on them.
 */
export async function loadTraderName(tradeId: string, signal: AbortSignal, request: typeof fetch = gatedFetch, withReturn = false): Promise<TraderProfile | TradeTraderWithReturn | null> {
  // No row any reader holds, so no request: the fill settles unnamed rather than spending a turn on
  // an answer that cannot exist.
  if (!ACTIVITY_ID_PATTERN.test(tradeId)) throw new TraderNameRefused(`Not a trade a reader holds: ${tradeId}`);
  let response = await request(tradeTraderPath(tradeId, withReturn), { signal });
  // An older API rejects unknown query parameters. Keep its trader name during a rolling release.
  if (withReturn && response.status === 400) response = await request(tradeTraderPath(tradeId), { signal });
  if (response.status === 404) throw new TraderNameMissing(`Trade not indexed yet: ${tradeId}`);
  if (REFUSED.has(response.status)) throw new TraderNameRefused(`Trader name refused: ${response.status}`);
  if (!response.ok) throw new Error(`Trader name unavailable: ${response.status}`);
  const body: unknown = await response.json();
  if (withReturn && body && typeof body === "object" && "profile" in body) {
    const enriched = tradeTraderWithReturnSchema.safeParse(body);
    return enriched.success ? enriched.data : traderProfileSchema.parse(body.profile);
  }
  return traderProfileSchema.parse(body);
}
