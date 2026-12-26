import { z } from "zod";
import { SOCIAL_PAGE_PATHS } from "@blast/core/lib/social-page-routes.ts";
import { socialPnlSchema, type SocialPnl } from "./pnl.ts";
import { portfolioCoinSchema, type PortfolioCoin, PORTFOLIO_RECEIVED_PARAM } from "./portfolio.ts";
import { socialAddressSchema, socialCallsignSchema } from "./primitives.ts";

/**
 * A page for any wallet address, so every address Blast shows opens on Blast rather than on an
 * explorer. `GET /api/social/wallets/{address}`: `auth: "none"`, bucket `social_read_portfolio`,
 * `cache: "public-fresh"`.
 *
 * The rule (Jose, 2026-12-18): whatever is on chain or on the fullnode, the page shows, for every
 * address. What Blast keeps private is the link between an address and an account:
 *
 * - `callsign`: the account the feed's naming rule gives the address (`social_wallet_owners`, a
 *   public, sharing account), as Holders names it; null otherwise. A private, not yet sharing or
 *   disputed account's address reads exactly like an address no account holds.
 * - `pnl`: the lifetime PnL of Blast coins (`contracts/pnl.ts`), from the indexer's holder
 *   balances at the PnL receipts' checkpoint.
 * - `coins`: everything the address holds now, SUI and stablecoins included, from the fullnode,
 *   with Blast's metadata and prices; null when the fullnode did not answer in time. With
 *   `research=page&received=1` each coin also has its cost and `received_atoms`, as the portfolio's do.
 *
 * `research=owner` alone answers only `address` and `callsign`, without waiting for the figures: the
 * web sends a wallet of a public account to that account's profile.
 *
 * Ownership is read on the primary, figures on the replica. A malformed address is
 * `400 invalid_parameter`. Edge-cached for 10 s and never served stale.
 */
export const SOCIAL_WALLET_PAGE_ROUTE = "GET /api/social/wallets/{address}";

/** `/api/social/wallets/{address}`. */
export function socialWalletPagePath(address: string): string {
  return `/api/social/wallets/${encodeURIComponent(address)}`;
}

/** What the web's wallet page asks for: the public book, and each coin with its cost and the part somebody sent. */
export function publicWalletPagePath(address: string): string {
  return `${socialWalletPagePath(address)}?research=page&${PORTFOLIO_RECEIVED_PARAM}=1`;
}

/** Only whose wallet this is (`socialWalletOwnerSchema`). */
export function walletOwnerPath(address: string): string {
  return `${socialWalletPagePath(address)}?research=owner`;
}

/** The web page for a wallet: `/wallet/{address}`. */
export function walletPagePath(address: string): string {
  return `${SOCIAL_PAGE_PATHS.wallet}/${encodeURIComponent(address)}`;
}

export const socialWalletOwnerSchema = z.strictObject({ address: socialAddressSchema, callsign: socialCallsignSchema.nullable() });

export const socialWalletPageSchema = z.strictObject({
  address: socialAddressSchema,
  callsign: socialCallsignSchema.nullable(),
  pnl: socialPnlSchema,
  coins: z.array(portfolioCoinSchema).nullable(),
});

export type SocialWalletPage = Readonly<{ address: string; callsign: string | null; pnl: SocialPnl; coins: readonly PortfolioCoin[] | null }>;
