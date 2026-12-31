import { padDevCoinsSchema } from "@blast/core/modules/launchpad-contract/pad-dev.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";
import { noSuchRead } from "#web/lib/unknown-route.ts";
import { MARKET_ROUTE_PREFIX } from "../blast-infra-browser.ts";

/** The most coins one answer holds. A dev with more has a `+` on their totals. */
const MOST = 100;

/** Every coin this wallet launched on Blast, newest first. Coins of other launchpads are not shown on Blast yet. Null from a server that cannot say who launched what. */
export async function readDevCoins(dev: string, signal: AbortSignal, request: typeof fetch = gatedFetch) {
  const response = await request(`${MARKET_ROUTE_PREFIX}/pads/coins?pad=blast&creator=${dev}&limit=${MOST}`, {
    credentials: "same-origin", headers: { accept: "application/json" }, signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  if (!response.ok) {
    if (await noSuchRead(response)) return null;
    throw new Error("Could not load");
  }
  const { coins, next_offset } = padDevCoinsSchema.parse(await response.json());
  return { coins: coins.filter(({ pad }) => pad === "blast"), more: next_offset !== null };
}
