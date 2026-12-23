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

/**
 * `?sale=<position>`: the trades behind one sale a card shows, from the first buy since the wallet last held none of
 * the coin to the sale itself, and the coin's price over that time. The line passes through each priced trade at
 * its own price. An API without this mode answers 400.
 */
export type SmartMoneySaleTrade = {
  atMs: number;
  side: "buy" | "sell";
  /** Tokens a presale delivered, at what the wallet paid in it. */
  presale: boolean;
  /** Null for an earlier sale nothing priced. */
  usd: string | null;
  amount: string;
};
export type SmartMoneySale = {
  sale: string;
  points: { atMs: number; priceUsd: number | null }[];
  /** Oldest first, the sale last. A long round keeps its first buy and its latest trades. */
  trades: SmartMoneySaleTrade[];
};
