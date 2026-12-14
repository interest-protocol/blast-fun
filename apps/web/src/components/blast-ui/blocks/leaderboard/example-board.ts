import type {
  SmartMoneyFill,
  SmartMoneyPage,
} from "@blast/core/modules/social/contracts/smart-money.ts";
import type { Player } from "./scores";

export const players: Player[] = [
  "1654321.22",
  "930100.11",
  "263000.12",
  "123456.78",
  "94.30",
].map((realizedUsd, i) => ({
  rank: i + 1,
  realizedUsd,
  wallet: "0x" + String(i + 1).repeat(64),
  callsign: i === 0 ? "mira" : null,
  avatarUrl: null,
  smart: true,
  buys: i + 1,
  sells: 2,
  wins: 1,
  losses: 1,
}));
export const sample: SmartMoneyPage = {
  asOfMs: 1797242400000,
  checkpoint: "1",
  wallets: players,
  trades: [],
  next: null,
};
export const winner = players[0]!;
export const sale: SmartMoneyFill = {
  position: "1:2:3:4",
  wallet: winner.wallet,
  callsign: winner.callsign,
  avatarUrl: null,
  timestampMs: sample.asOfMs,
  digest: "1".repeat(44),
  side: "sell",
  venue: "curve",
  coin: "0x2::sui::SUI",
  symbol: "SUI",
  decimals: 9,
  icon: null,
  amount: "1000000000",
  quote: "USD",
  quoteAmount: "884520000",
  usd: "884.52",
  costUsd: "200.00",
  profitUsd: "684.52",
  returnPct: "342.26",
  smart: true,
};
export const loss: SmartMoneyFill = {
  ...sale,
  position: "1:2:3:5",
  usd: "169.70",
  profitUsd: "-30.30",
  returnPct: "-15.15",
};
