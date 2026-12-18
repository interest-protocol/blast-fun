export const SMART_MONEY_PATH = "/api/social/home/smart-money";

/**
 * Smart Money on blast-infra's ranking (`chain_read_v1.account_pnl_rank`, behind
 * `BLAST_SMART_MONEY_INFRA_RANK`): a wallet whose entity (its account, or the wallet alone) ranks at
 * most this high by realized USD. Ties share a rank, so a tie at the cutoff tags more than this many
 * entities. blast-infra holds its own copy for the live `top_trader` label; the two must agree.
 */
export const SMART_MONEY_RANK_CUTOFF = 10;
/** ...and whose realized USD is strictly above this (so a top-ranked entity at a loss is not tagged). */
export const SMART_MONEY_MIN_REALIZED_USD = 0;

/** The worker's leaderboard read (`?leaderboard=1`): the wallets with positive net, the best this many. */
export const SMART_MONEY_LEADERBOARD_LIMIT = 50;

/**
 * Which rule `smart` follows on this page, so a client never hard-codes it. `net`: positive realized USD
 * on the worker's own positions; the leaderboard read lists only the best `cutoff` (50) of those, every
 * other read tags any (`cutoff` null). `realized`: blast-infra's realized rank, at most `cutoff`, with
 * positive realized USD, on every read (the leaderboard read lists exactly those wallets, by rank).
 */
export type SmartMoneyRule = { basis: "realized" | "net"; cutoff: number | null };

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
export type SmartMoneyPage = {
  levels?: TraderLevels;
  /** The rule `smart` (and `levels.smart`) follows on this page. Absent on older responses. */
  smartRule?: SmartMoneyRule;
  asOfMs: number;
  checkpoint: string;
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

/**
 * Who made a recent group fill, as the public Smart Money feed names it: the wallet, the fill's activity id
 * (`SmartMoneyFill.position`) and its transaction digest. Optional so a reply from an older server still
 * parses. A wallet the feed hides is never a group member, so its fills are absent rather than unnamed and
 * `wallet` is a string today; null stays allowed so a later rule can hide a name without breaking readers.
 */
export type TraderFillIdentity = {
  wallet?: string | null;
  position?: string;
  digest?: string;
};

export type TraderGroup = {
  wallets: number;
  totals: (TraderFlow & { fills: number })[];
  recent: (TraderFlow & TraderFillIdentity & { timestampMs: number })[];
};

export type TraderLevels = {
  coin: string;
  profitable: number;
  smart: TraderGroup;
  top: TraderGroup;
};
