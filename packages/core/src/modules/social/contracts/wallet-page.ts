import { z } from "zod";

import { SOCIAL_PAGE_PATHS } from "@blast/core/lib/social-page-routes.ts";

import { socialPnlSchema, type SocialPnl } from "./pnl.ts";
import { socialAddressSchema, socialCallsignSchema } from "./primitives.ts";

/**
 * A page for any wallet address, so every address Blast shows opens on Blast rather than on an
 * explorer. `GET /api/social/wallets/{address}`: `auth: "none"`, bucket `social_read_portfolio`,
 * `cache: "public-fresh"`. Who owns the address is read on the primary, the figures on the replica.
 *
 * Privacy follows the per-wallet rule the sales list already applies (`home/smart-money.ts`):
 *
 * - **Named** (`social_wallet_owners` gives it to a public, sharing account, the feed's naming
 *   rule): the answer names only that account's callsign, and the page opens `/@callsign`, whose
 *   own portfolio switch decides what a visitor sees. No figures are answered here.
 * - **Linked but not named** (a private or not yet sharing account): `403 portfolio_private`,
 *   without naming the account.
 * - **No account:** chain data only, as Holders answers an unnamed wallet: the lifetime PnL of
 *   Blast coins (`contracts/pnl.ts`), with balances from the indexer's holder balances, which cover
 *   every owner.
 *
 * A malformed address is `400 invalid_parameter`. Edge-cached for 10 s and never served stale, so a
 * wallet linked or made private stops answering figures within 10 s; a refusal is never cached.
 */
export const SOCIAL_WALLET_PAGE_ROUTE = "GET /api/social/wallets/{address}";

/** `/api/social/wallets/{address}`. */
export function socialWalletPagePath(address: string): string {
  return `/api/social/wallets/${encodeURIComponent(address)}`;
}

/** The web page for a wallet: `/wallet/{address}`. */
export function walletPagePath(address: string): string {
  return `${SOCIAL_PAGE_PATHS.wallet}/${encodeURIComponent(address)}`;
}

export const socialWalletPageSchema = z.union([
  z.strictObject({ address: socialAddressSchema, callsign: socialCallsignSchema, pnl: z.null() }),
  z.strictObject({ address: socialAddressSchema, callsign: z.null(), pnl: socialPnlSchema }),
]);

export type SocialWalletPage =
  | Readonly<{ address: string; callsign: string; pnl: null }>
  | Readonly<{ address: string; callsign: null; pnl: SocialPnl }>;
