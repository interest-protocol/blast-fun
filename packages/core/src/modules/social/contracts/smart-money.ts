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
export type SmartMoneyPage = {
  asOfMs: number;
  checkpoint: string;
  /** Publicly attributed trading wallets on the first all-outcomes profile page only. */
  publicWallets?: string[];
  /** Every wallet the account shows publicly now, traded or not, on that same page. May be longer than `wallets`. */
  accountWallets?: string[];
  wallets: SmartMoneyScore[];
  trades: SmartMoneyFill[];
  next: string | null;
};
