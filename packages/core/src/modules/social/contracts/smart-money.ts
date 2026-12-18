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
  levels?: TraderLevels;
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
