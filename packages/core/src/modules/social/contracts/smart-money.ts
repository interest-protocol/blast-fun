export const SMART_MONEY_PATH = "/api/social/home/smart-money";

/** The worker's leaderboard read (`?leaderboard=1`): the wallets with positive net, the best this many. */
export const SMART_MONEY_LEADERBOARD_LIMIT = 50;

/**
 * Which rule `smart` follows on this page, so a client never hard-codes it. `net`: positive realized USD
 * on the worker's own positions; the leaderboard read lists only the best `cutoff` (50) of those, every
 * other read tags any (`cutoff` null). `realized` (`BLAST_SMART_MONEY_INFRA_RANK`): blast-infra's label, a realized
 * rank of at most `cutoff` with positive realized USD, where an account's wallets shown by name rank together
 * and every other wallet alone. The same on every read (the leaderboard read lists exactly those wallets, by rank).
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
  /** The rule `smart` follows on this page. Absent on older responses. */
  smartRule?: SmartMoneyRule;
  asOfMs: number;
  checkpoint: string;
  wallets: SmartMoneyScore[];
  trades: SmartMoneyFill[];
  next: string | null;
};
