import { z } from "zod";

import {
  portfolioAtomsSchema,
  portfolioBasisCompleteSchema,
  portfolioBasisUsdExactSchema,
  portfolioReceivedAtomsSchema,
  portfolioBasisUsdSchema,
  portfolioPnlMultipleSchema,
  portfolioPnlUsdSchema,
} from "./portfolio.ts";
import { socialAddressSchema } from "./primitives.ts";

/**
 * The signed-in account's position in one coin, for the coin page: the profile's cost basis
 * (`readSettledBasis` + `costBasisFiguresOf`, the `basis` scope over every linked wallet), kept to
 * one coin. `GET /api/social/me/portfolio/position?coin=<coin type>`: `auth: "account"`, bucket
 * `social_read`, `cache: "private"`. `wallet=` keeps it to one linked wallet, as on `/me/portfolio`.
 *
 * - `balance`: what the account's wallets hold of the coin at `wallet_sync.checkpoint`, in atoms;
 *   `"0"` when none holds it. `wallets` splits it by wallet (positive balances only), so a client
 *   can tell the index has caught up with the balance a wallet reports now.
 * - The basis figures are the profile's for the same coin. `basis_unavailable_reason` says why an
 *   incomplete basis is incomplete when the reason is known: `transfer_in` when only tokens somebody
 *   sent have no cost, `missing_trade_classification` for a trade the indexer has not classified.
 * - `basis_exact=1` adds `basis_usd_exact`, the cost before rounding to cents.
 * - `received=1` leaves the tokens somebody sent out of the basis instead, and says how many there
 *   are (`received_atoms`).
 *
 * A malformed coin type is `400 invalid_parameter`.
 */
export const SOCIAL_PORTFOLIO_POSITION_ROUTE = "GET /api/social/me/portfolio/position";
export const SOCIAL_PORTFOLIO_POSITION_PATH = "/api/social/me/portfolio/position";

/** `/api/social/me/portfolio/position?coin=`. */
export function socialPortfolioPositionPath(coinType: string): string {
  return `${SOCIAL_PORTFOLIO_POSITION_PATH}?${new URLSearchParams({ coin: coinType }).toString()}`;
}

export const PORTFOLIO_POSITION_BASIS_REASONS = ["missing_trade_classification", "transfer_in"] as const;

export const socialPortfolioPositionSchema = z.strictObject({
  coin_type: z.string().regex(/^0x[0-9a-f]+::[^:]+::[^:]+/),
  wallet_sync: z.strictObject({
    status: z.enum(["ready", "syncing", "stale"]),
    checkpoint: z.string().regex(/^(0|[1-9][0-9]*)$/).nullable(),
    as_of_ms: z.number().int().min(0).nullable(),
  }),
  balance: portfolioAtomsSchema,
  wallets: z.array(z.strictObject({ address: socialAddressSchema, balance: portfolioAtomsSchema })).max(100).readonly(),
  basis_usd: portfolioBasisUsdSchema,
  basis_usd_exact: portfolioBasisUsdExactSchema.optional(),
  received_atoms: portfolioReceivedAtomsSchema.optional(),
  basis_complete: portfolioBasisCompleteSchema,
  basis_unavailable_reason: z.enum(PORTFOLIO_POSITION_BASIS_REASONS).optional(),
  pnl_usd: portfolioPnlUsdSchema,
  pnl_multiple: portfolioPnlMultipleSchema,
});

export type SocialPortfolioPosition = Readonly<z.infer<typeof socialPortfolioPositionSchema>>;
