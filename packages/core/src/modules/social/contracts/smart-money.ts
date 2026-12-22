export const SMART_MONEY_PATH = "/api/social/home/smart-money";

export type SmartMoneyScore = {
  wallet: string | null;
  callsign: string | null;
  avatarUrl: string | null;
  smart: boolean;
  realizedUsd: string | null;
  buys: number;
  sells: number;
  wins: number;
  losses: number;
};
export type SmartMoneyFill = {
  position: string;
  wallet: string | null;
  callsign: string | null;
  avatarUrl: string | null;
  timestampMs: number;
  digest: string;
  side: "buy" | "sell";
  venue: string;
  coin: string;
  symbol: string;
  decimals: number;
  icon: string | null;
  amount: string | null;
  quote: string;
  quoteAmount: string;
  usd: string | null;
  costUsd: string | null;
  profitUsd: string | null;
  returnPct: string | null;
  smart: boolean;
};
/**
 * Which wallets count as Smart Money. Absent means the original rule: net realized profit above
 * zero across Blast. `cutoff` keeps only the top that many wallets on `basis`, and only those in profit.
 */
export type SmartMoneyRule = { basis: "realized" | "net"; cutoff: number | null };

export type SmartMoneyPage = {
  levels?: TraderLevels;
  smartRule?: SmartMoneyRule;
  asOfMs: number;
  /** Absolute upper bound on browser reuse, from the original public wallet read. */
  reuseUntilMs?: number;
  checkpoint: string;
  /** Publicly attributed trading wallets on the first all-outcomes profile page only. */
  publicWallets?: string[];
  /** Every wallet the account shares now, traded or not, on that same page. */
  accountWallets?: string[];
  wallets: SmartMoneyScore[];
  trades: SmartMoneyFill[];
  next: string | null;
};

/** Raw atoms, grouped by market so hiding a venue also hides its contribution. */
export type TraderFlow = {
  side: "buy" | "sell";
  quote: string;
  venue: string;
  amount: string;
  quoteAmount: string;
};

export type TraderGroup = {
  wallets: number;
  totals: (TraderFlow & { fills: number })[];
  recent: (TraderFlow & { timestampMs: number })[];
};

export type TraderLevels = {
  coin: string;
  rule?: SmartMoneyRule;
  profitable: number;
  smart: TraderGroup;
  top: TraderGroup;
};
