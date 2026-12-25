export type HomeWallet = Readonly<{ address: string; label: string }>;

/** Owner-only portfolio figures shared by the persistent account bar and trading UI. */
export type TodayMove = Readonly<{ usd: number; pct: number }>;

export type PortfolioSummary = Readonly<{
  /** Complete USD value; null when holdings or any required price are unavailable. */
  total_usd: number | null;
  /** Available USD subtotal when unpriced assets make the complete total unknown. */
  known_value_usd?: number;
  /** Holdings were read successfully, but at least one held asset has no USD valuation. */
  unpriced_assets?: true;
  /** The last refresh failed: these are the figures of the read before it. */
  outdated?: true;
  /** Today's move; null unless every input is known. */
  today: TodayMove | null;
  /** The same categories as the Portfolio page; absent until its read arrives. */
  breakdown?: Readonly<{ coins: number | null; committed: number | null; claimable: number | null }>;
  /** With `unpriced_assets`: each category's priced part, which add up to `known_value_usd`. */
  known_breakdown?: Readonly<{ coins: number; committed: number; claimable: number }>;
  /** The wallet's SUI and USDC, from the same read; absent until its balances arrive. */
  wallet?: Readonly<{ sui: WalletCoin; usdc: WalletCoin }>;
}>;

/** One pay coin in the wallet: its amount in whole coins and its dollar value (null without a price). */
export type WalletCoin = Readonly<{ units: number; usd: number | null }>;

/** A total nobody knows. Never a figure: "$0.00" reads as an empty wallet. */
export const NO_TOTAL = "—";
export const UNAVAILABLE_NOTE = "Portfolio value unavailable.";
export const UNPRICED_NOTE = "Some assets are unpriced.";
export const OUTDATED = "Not up to date";

/** Why a total has its star, in a sentence; null for a total that is whole and new. */
export function totalNote({ hasUnpricedAssets, outdated }: Readonly<{ hasUnpricedAssets?: boolean; outdated?: boolean }>): string | null {
  if (outdated) return `${OUTDATED}.`;
  return hasUnpricedAssets ? UNPRICED_NOTE : null;
}

/** The total, or what is known of it. Nothing priced yet is unknown, not zero. */
export function portfolioValue(summary: PortfolioSummary): number | null {
  return summary.total_usd ?? (summary.known_value_usd || null);
}

export type PortfolioSummaryState =
  /** Reading: the header shows a loading label. */
  | Readonly<{ status: "loading" }>
  /** No account yet, a refusal or a failed read. */
  | Readonly<{ status: "unavailable" }>
  | Readonly<{ status: "ready"; summary: PortfolioSummary }>;

export const PORTFOLIO_UNAVAILABLE: PortfolioSummaryState = Object.freeze({ status: "unavailable" });
export const PORTFOLIO_LOADING: PortfolioSummaryState = Object.freeze({ status: "loading" });

/** `atoms` / 10^`decimals` as a number, exact to the cent for any u64. */
export function atomsToUnits(atoms: string, decimals: number): number {
  const value = BigInt(atoms);
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const cents = ((value % scale) * 100n) / scale;
  return Number(whole) + Number(cents) / 100;
}
