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
import type {
  HomeTraderResults,
  TraderHeldCoin,
  TraderResultList,
  TraderSoldCoin,
} from "@blast/core/modules/social/contracts/trader-results.ts";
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
/** One page of an account's sales of one coin, from two shared wallets. */
export function accountSample(callsign: string, next: string | null = null): SmartMoneyPage {
  const own = { wallet: null, callsign };
  const sales = [
    accountSale,
    {
      ...accountSale,
      position: "1:2:3:6",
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
    trades: sales.map((t) => ({ ...t, ...own })),
    next,
  };
}

const coin = (symbol: string, n: number, pnl_usd: string) => ({
  coin_type: "0x" + String(n).repeat(64) + "::" + symbol.toLowerCase() + "::" + symbol,
  symbol,
  icon_url: null,
  decimals: 9,
  pnl_usd,
});
const units = (n: number) => n + "0".repeat(9);
const soldCoin = (
  symbol: string,
  n: number,
  pnl: string,
  rest: Pick<TraderSoldCoin, "cost_usd" | "sold_usd" | "sales">,
): TraderSoldCoin => ({
  ...coin(symbol, n, pnl),
  amount: units(1_000_000),
  sold_on: "2026-12-1" + n,
  ...rest,
});
/** One million of a coin bought and still held; `received` more came from somebody else. */
export const heldCoin = (
  symbol: string,
  n: number,
  pnl: string,
  rest: Pick<TraderHeldCoin, "cost_usd" | "value_usd"> & Partial<TraderHeldCoin>,
): TraderHeldCoin => ({
  ...coin(symbol, n, pnl),
  balance: units(1_000_000),
  bought: units(1_000_000),
  held_since: "2026-12-0" + n,
  ...rest,
});
const list = <Coin>(usd: string, ...coins: Coin[]): TraderResultList<Coin> => ({ usd, total: coins.length, coins });
/** The three lists of Mira's figure: 1,650,804.52 − 30.30 + 3,547.00 = 1,654,321.22. */
export const miraResults: HomeTraderResults = {
  pnl_usd: "1654321.22",
  as_of_ms: sample.asOfMs,
  wins: list(
    "1650804.52",
    soldCoin("ORBIT", 3, "1650000.00", { cost_usd: "12000.00", sold_usd: "1662000.00", sales: 14 }),
    { ...soldCoin("SUI", 2, "804.52", { cost_usd: "600.00", sold_usd: "1404.52", sales: 2 }), coin_type: sale.coin, amount: "13820625000000000" },
  ),
  losses: list("-30.30", soldCoin("LUNA", 4, "-30.30", { cost_usd: "200.00", sold_usd: "169.70", sales: 1 })),
  holding: list(
    "3547.00",
    heldCoin("PIP", 1, "3200.00", { cost_usd: "5200.00", value_usd: "8400.00" }),
    heldCoin("MRDN", 5, "-310.25", { cost_usd: "1810.50", value_usd: "2100.35", balance: units(1_400_200) }),
    heldCoin("WARP", 6, "657.25", { cost_usd: "282.75", value_usd: "940.00", held_since: null }),
    heldCoin("GIFT", 7, "0.00", { cost_usd: "0", value_usd: "120.00", bought: "0", held_since: null }),
  ),
};

/** A trader with more wins than an open row shows at first. */
export const longResults: HomeTraderResults = {
  ...miraResults,
  pnl_usd: "781.00",
  wins: list(
    "780.00",
    ...Array.from({ length: 12 }, (_, i) => 120 - i * 10).map((won) =>
      soldCoin("WIN" + won, 1, won + ".00", { cost_usd: "50.00", sold_usd: 50 + won + ".00", sales: 1 }),
    ),
  ),
  losses: list("0.00"),
  holding: list("1.00", heldCoin("PIP", 1, "1.00", { cost_usd: "4.00", value_usd: "5.00" })),
};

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

/** An account's three lists: Mira has all of them, the others made their whole figure on one coin they still hold. */
export function accountResults(callsign: string): HomeTraderResults {
  if (callsign === "mira") return miraResults;
  const pnl = accounts.find((t) => t.key === "c:" + callsign)?.portfolio.pnl_usd ?? "0.00";
  const held = Number(pnl) ? [heldCoin("PIP", 1, pnl, { cost_usd: "2000.00", value_usd: (2000 + Number(pnl)).toFixed(2) })] : [];
  return { pnl_usd: pnl, as_of_ms: clockMs, wins: list("0.00"), losses: list("0.00"), holding: list(pnl, ...held) };
}

export const mira: AccountPlayer = accountPlayer(board.traders[0]!, board.clock_ms)!;
