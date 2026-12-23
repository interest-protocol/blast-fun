import type {
  SmartMoneyFill,
  SmartMoneyPage,
  SmartMoneyScore,
} from "@blast/core/modules/social/contracts/smart-money.ts";
import type {
  HomeTrader,
  HomeTraderHolding,
  HomeTradersPage,
} from "@blast/core/modules/social/contracts/home.ts";
import { accountPlayer, type AccountPlayer, type Player } from "./scores.ts";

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
  amount: "6910312500000000",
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

// An account's read names no wallet: each shared wallet's score and every
// sale carry the account's callsign and a null address.
export const accountScore: SmartMoneyScore = {
  wallet: null,
  callsign: "mira",
  avatarUrl: null,
  smart: true,
  realizedUsd: "654.22",
  buys: 3,
  sells: 2,
  wins: 1,
  losses: 1,
};
export const accountSale: SmartMoneyFill = {
  ...sale,
  wallet: null,
  callsign: "mira",
};
export const accountLoss: SmartMoneyFill = {
  ...loss,
  wallet: null,
  callsign: "mira",
};
/** One page of an account's wins or losses, from two shared wallets. */
export function accountSample(
  callsign: string,
  outcome: "wins" | "losses" = "wins",
  next: string | null = null,
): SmartMoneyPage {
  const own = { wallet: null, callsign };
  const wins = [
    accountSale,
    {
      ...accountSale,
      position: "1:2:3:6",
      symbol: "PIP",
      timestampMs: sale.timestampMs - 86_400_000,
      usd: "520.00",
      costUsd: "400.00",
      profitUsd: "120.00",
      returnPct: "30",
    },
  ];
  return {
    ...sample,
    wallets: [
      { ...accountScore, ...own },
      {
        ...accountScore,
        ...own,
        realizedUsd: "120.00",
        buys: 1,
        sells: 1,
        losses: 0,
      },
    ],
    trades: (outcome === "wins" ? wins : [accountLoss]).map((t) => ({
      ...t,
      ...own,
    })),
    next,
  };
}

export const clockMs = 1797242400000;
const holding = (
  symbol: string,
  value_usd: string,
  pnl_usd: string,
  n: number,
): HomeTraderHolding => ({
  presale_id: null,
  launch_id: "0x" + n.toString(16).padStart(64, "0"),
  symbol,
  icon_url: null,
  decimals: 9,
  balance: "1000000000",
  value_usd,
  share_bps: null,
  pnl_usd,
});
/** One ranked account. `name` null leaves only the callsign. */
export function account(
  rank: number,
  callsign: string,
  pnl: string,
  extra: Partial<HomeTrader> & { name?: string | null } = {},
): HomeTrader {
  const { name = null, ...rest } = extra;
  return {
    key: "c:" + callsign,
    rank,
    actor: {
      type: "account",
      callsign,
      display_name: name,
      avatar_url: null,
      x_handle: null,
      verified: false,
      path: "/@" + callsign,
    },
    followers: null,
    buys: null,
    sells: null,
    commits: null,
    claims: null,
    latest_ms: clockMs,
    latest_kind: "trade_sell",
    events_total: 0,
    coins: [],
    coins_total: 0,
    portfolio: { public: true, value_usd: "1000.00", pnl_usd: pnl },
    holdings: [],
    holdings_total: 0,
    pnl_as_of_ms: clockMs,
    ...rest,
  };
}
const held = [
  holding("PIP", "8400.00", "6200.00", 1),
  holding("MRDN", "2100.50", "-310.25", 2),
  holding("ORBIT", "940.00", "120.00", 3),
  holding("LUNA", "120.00", "-4.10", 4),
];
export const accounts: HomeTrader[] = [
  account(1, "mira", "1654321.22", {
    name: "Mira",
    holdings: held,
    holdings_total: 7,
  }),
  account(2, "long_leaderboard_nm", "930100.11", {
    holdings: held.slice(1, 3),
    holdings_total: 2,
  }),
  account(3, "kai", "263000.12", { holdings: held.slice(0, 1), holdings_total: 1 }),
  account(4, "solstice", "123456.78", {
    name: "Solstice Capital",
    holdings: held,
    holdings_total: 4,
  }),
  // Its figure could not be computed this minute, so the board keeps the last one.
  account(5, "blezzed", "9854.65", {
    pnl_as_of_ms: clockMs - 2 * 60 * 60_000,
    holdings: held.slice(2),
    holdings_total: 2,
  }),
  account(6, "quiet", "0.00"),
  // Last computed the day before, so its time carries the date.
  account(7, "nightowl", "512.40", {
    pnl_as_of_ms: clockMs - 26 * 60 * 60_000,
    holdings: held.slice(3),
    holdings_total: 1,
  }),
  account(8, "rekt", "-1230.75", { holdings: held.slice(1, 2), holdings_total: 1 }),
];
export const board: HomeTradersPage = {
  window: "24h",
  clock_ms: clockMs,
  as_of: { checkpoint: 1, timestamp_ms: clockMs, lag_ms: 0 },
  search: "",
  page: 1,
  limit: 50,
  total: accounts.length,
  global_total: accounts.length,
  traders: accounts,
};

export const mira: AccountPlayer = accountPlayer(
  board.traders[0]!,
  accountSample("mira").wallets,
  board.clock_ms,
)!;
