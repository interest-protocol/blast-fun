import { traderProfilePath, traderProfileSchema, type TraderProfile, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";

/** A 4xx says the ask itself is wrong, so asking again would only repeat it. */
export class TraderNameRefused extends Error {}

/**
 * Who one wallet was at one moment, or `null` when nothing names it.
 *
 * One wallet per URL, carrying the trade's own chain time, so every tab watching that fill asks the
 * very same URL and the answer is shared for 10 s at the edge: the origin reads a stranger once
 * however many tabs are open (`contracts/trader-profiles.ts`). `credentials: "omit"` because the
 * answer is nobody's in particular — the naming rule is the same for every viewer.
 */
export async function loadTraderName(trader: TraderProfileRequest, signal: AbortSignal, request: typeof fetch = gatedFetch): Promise<TraderProfile | null> {
  const response = await request(traderProfilePath(trader), { credentials: "omit", signal });
  if (response.status >= 400 && response.status < 500) throw new TraderNameRefused(`Trader name refused: ${response.status}`);
  if (!response.ok) throw new Error(`Trader name unavailable: ${response.status}`);
  return traderProfileSchema.parse(await response.json());
}
