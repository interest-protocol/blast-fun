import { ACTIVITY_ID_PATTERN, tradeTraderPath, traderProfileSchema, type TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";

/**
 * The ask itself is wrong, so asking again would only repeat the answer: a malformed cursor (400).
 * Every other refusal — a rate limit, a gate challenge, a timeout — is the server being busy or
 * unwell, which is a failure to hold off from and try again.
 */
const REFUSED = new Set([400]);

export class TraderNameRefused extends Error {}

/**
 * The reader has no row at that cursor — `404 not_found`, never cached. It means "not yet", not "no":
 * the live hint can reach this tab before the replica has the row. A row that exists but names nobody
 * is a `null` answer instead, so this is worth exactly one more ask (`tape-names.ts`).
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
export async function loadTraderName(tradeId: string, signal: AbortSignal, request: typeof fetch = gatedFetch): Promise<TraderProfile | null> {
  // No row any reader holds, so no request: the fill settles unnamed rather than spending a turn on
  // an answer that cannot exist.
  if (!ACTIVITY_ID_PATTERN.test(tradeId)) throw new TraderNameRefused(`Not a trade a reader holds: ${tradeId}`);
  const response = await request(tradeTraderPath(tradeId), { signal });
  if (response.status === 404) throw new TraderNameMissing(`Trade not indexed yet: ${tradeId}`);
  if (REFUSED.has(response.status)) throw new TraderNameRefused(`Trader name refused: ${response.status}`);
  if (!response.ok) throw new Error(`Trader name unavailable: ${response.status}`);
  return traderProfileSchema.parse(await response.json());
}
