/** What the pages of one wallet, sale, schedule and coin read, and the lists a trader keeps: watchlist, drafts and payouts. */

import { COIN_NAME_READ_PATH, coinNameRead } from "@blast/core/modules/social/contracts/coin-names.ts";
import { createDraftPageSchema, SOCIAL_CREATE_DRAFTS_PATH } from "@blast/core/modules/social/contracts/create.ts";
import { HISTORY_API, savedSchema } from "@blast/core/modules/social/contracts/history.ts";
import { homeTradersPageSchema } from "@blast/core/modules/social/contracts/home-schemas.ts";
import { socialPnlSchema } from "@blast/core/modules/social/contracts/pnl.ts";
import { SOCIAL_PORTFOLIO_POSITION_PATH, socialPortfolioPositionSchema } from "@blast/core/modules/social/contracts/portfolio-position.ts";
import { PROMOTION_READ_PATH, PROMOTIONS_PATH, promotionRead, promotionsList } from "@blast/core/modules/social/contracts/promotions.ts";
import { SOCIAL_REWARDS_PATH, socialRewardsResponseSchema } from "@blast/core/modules/social/contracts/rewards.ts";
import { routedHistorySchema, routedTradesSchema } from "@blast/core/modules/social/contracts/routed-trades.ts";
import { socialWalletPageSchema } from "@blast/core/modules/social/contracts/wallet-page.ts";
import { walletTradesSchema } from "@blast/core/modules/social/contracts/wallet-trades.ts";
import { WEEK_TRADERS_PATH, weekTradersSchema } from "@blast/core/modules/social/contracts/week-traders.ts";
import { SOCIAL_WATCHLIST_PATH, socialWatchlistPageSchema } from "@blast/core/modules/social/contracts/watchlist.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { VestingDetail } from "@blast/core/modules/vesting/model.ts";
import { publicVestingSchema, walletVestingSchedulesSchema } from "@blast/core/modules/vesting/responses.ts";

import { COIN_FIXTURE } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { FIXTURE_NOW, FIXTURE_SALE_KEYS, fixtureDetail } from "../../../../packages/core/test/fixtures/presale-pages/presale-fixtures.ts";
import { COINS, VIEWER } from "./board.ts";
import { checked } from "./reads.ts";
import { json, sessionOf, unauthorized, type Route, type RouteRequest } from "./route.ts";

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;
const signedIn = (handle: Route["handle"]): Route["handle"] => (r) => sessionOf(r) ? handle(r) : unauthorized();
const missing = () => json({ error: { code: "not_found", message: "Not found" } }, 404);
const asOf = () => ({ checkpoint: 100, timestamp_ms: Date.now() - 1_000, lag_ms: 1_000 });

/** The vesting page's schedule: half its time has gone by, and the wallet has claimed a part of it. */
export const SCHEDULE_ID = `0x${"7".repeat(64)}`;
const schedule = () => {
  const start = Date.now() - 45 * DAY_MS;
  return checked(publicVestingSchema, {
    schedule_id: SCHEDULE_ID, coin_type: COINS.MOON!.coinType, beneficiary: VIEWER.address, creator: `0x${"c".repeat(64)}`,
    total: "1234567890000000000", released: "200000000000000000", refunded: "0", refund_recipient: null, cancel_cap_id: null,
    terms: { kind: "linear", start_ms: String(start), cliff_ms: "0", period_ms: String(DAY_MS), periods: "90" },
    status: "active", created_timestamp_ms: String(start), created_digest: "5".repeat(43), coin_name: "Paper Moon", coin_symbol: "MOON",
    coin_decimals: 9, coin_icon_url: null, indexed: true,
  });
};

/** A coin's own page has one of every kind: monthly after a wait, all on one day, streaming, one that can be canceled, and one that ended. */
function coinSchedules(coinType: string) {
  const base = schedule(), now = Date.now(), month = 30.4375 * DAY_MS;
  // The dev is in two of them: one pays them, the other is theirs to cancel.
  const dev = COIN_FIXTURE.creator, id = (digit: string) => `0x${digit.repeat(64)}`, atoms = (coins: number) => (BigInt(coins) * 1_000_000_000n).toString();
  const linear = (days: number, period: number, periods: number, cliff = 0) => ({ kind: "linear" as const, start_ms: String(now - days * DAY_MS), period_ms: String(period), periods: String(periods), cliff_ms: String(cliff) });
  const rows = [
    { beneficiary: dev, total: atoms(12_000_000), released: "0", terms: linear(15, month, 24, 3 * month) },
    { beneficiary: id("e"), total: atoms(6_000_000), released: "0", terms: { kind: "checkpoints" as const, checkpoints: [{ timestamp_ms: String(now + 200 * DAY_MS), cumulative_amount: atoms(6_000_000) }] } },
    { beneficiary: VIEWER.address, total: atoms(4_000_000), released: atoms(400_000), terms: linear(60, 1, 365 * DAY_MS) },
    { beneficiary: id("d"), total: atoms(2_000_000), released: "0", refund_recipient: dev, terms: linear(40, month, 12) },
    { beneficiary: id("f"), total: atoms(500_000), released: atoms(500_000), status: "closed" as const, terms: linear(100, DAY_MS, 90) },
  ];
  return rows.map((row, at) => ({ ...checked(publicVestingSchema, { ...base, coin_type: coinType, schedule_id: id(String(at + 1)), ...row }), developer: dev }));
}

/** The fixture sales stand still in time. Their dates move with today's, so an open sale is open. */
function today(value: unknown): unknown {
  if (typeof value === "number") return Math.abs(value - FIXTURE_NOW) < YEAR_MS ? value + Date.now() - FIXTURE_NOW : value;
  if (Array.isArray(value)) return value.map(today);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, today(entry)]));
}
const SALES = new Map(FIXTURE_SALE_KEYS.map((key) => { const detail = fixtureDetail(key); return [detail.presale.presale_id, detail]; }));
/** The first sale that takes money now. */
export const OPEN_SALE_ID = [...SALES.values()].find(({ presale }) => presale.phase === "open")!.presale.presale_id;

/** Who made the most this week, best first. */
const WEEK_TRADERS = [["mika", "Mika", "1240.50"], ["rho", "Rho", "812.00"], ["aleks_whitfield", "Aleksandra Konstantinopoulou-Whitfield", "264.10"], ["dizzy", "Dizzy", "42.10"]] as const;

const PNL = {
  scope: "indexed_sale_coins", period: "since_launch", totals: { realized_usd: "12.40", unrealized_usd: "-3.10", total_usd: "9.30" }, assets: [],
  history_complete: true, wallet_sync: { status: "ready", checkpoint: "100", as_of_ms: 1_000 },
} as const;

const walletTrade = (at: number, symbol: string) => ({
  id: `trade-${at}`, digest: `${"6".repeat(42)}${at + 1}`, timestamp_ms: String(Date.now() - at * DAY_MS), kind: at % 2 ? "trade_sell" : "trade_buy",
  coin_type: COINS.MOON!.coinType, symbol, decimals: 9, coin_atoms: "1234567890123456789", quote_type: SUI_COIN_TYPE, quote_symbol: "SUI", quote_decimals: 9,
  quote_atoms: "1250000000", usd_value: at % 2 ? "1234567.89" : "4.00", settlement: "wallet", venue: "blast_curve",
});

/** One wallet's trades of one coin: three buys and a sell, the newest first. */
function coinTrades(coinType: string) {
  const symbol = coinType.split("::").at(-1)!;
  const rows = [[2, "trade_sell", 60, "2400.00"], [5, "trade_buy", 90, "3310.00"], [9, "trade_buy", 120, "2980.50"], [12, "trade_buy", 150, "2105.25"]] as const;
  const trades = rows.map(([days, kind, millions, usd]) => ({ ...walletTrade(days, symbol), coin_type: coinType, kind, decimals: 6, coin_atoms: `${millions}000000000000`, quote_atoms: String(Math.round(Number(usd) / 3.2 * 1e9)), usd_value: usd }));
  const total = (kind: "trade_buy" | "trade_sell") => {
    const side = trades.filter(trade => trade.kind === kind);
    const sum = (key: "coin_atoms" | "quote_atoms") => side.reduce((all, trade) => all + BigInt(trade[key]), 0n).toString();
    return { kind, decimals: 6, coin_atoms: sum("coin_atoms"), quote_symbol: "SUI", quote_type: SUI_COIN_TYPE, quote_decimals: 9, quote_atoms: sum("quote_atoms"), usd_value: side.reduce((all, trade) => all + Number(trade.usd_value), 0).toFixed(2), count: side.length, gross: false };
  };
  return { trades, summary: [total("trade_buy"), total("trade_sell")] };
}

/** What the viewer holds of the coin above, and made on it. */
function ownCoin() {
  const { coinType, name } = COINS.AUG!, balance = "300000000000000";
  const asset = { presale_id: null, launch_id: `0x${"a".repeat(64)}`, coin_type: coinType, symbol: "AUG", icon_url: null, tracked_balance: balance, basis_usd: "6996.46", realized_usd: "1000.71", unrealized_usd: "8933.54", total_usd: "9934.25" };
  return { pnl: { ...PNL, assets: [asset] }, coins: [{ coin_type: coinType, symbol: "AUG", name, decimals: 6, balance, value_usd: "15930.00", basis_usd: "6996.46", basis_complete: true, pnl_usd: "8933.54", pnl_multiple: null }] };
}

function sale({ params }: RouteRequest) {
  const detail = SALES.get(params.presaleId!);
  return detail ? json(today(detail)) : missing();
}

export const pageRoutes: Route[] = [
  { method: "GET", path: "/api/vesting", handle: ({ url }) => {
    const q = url.searchParams.get("q") ?? "";
    return json({ schedules: q.includes("::") && q !== COINS.MOON!.coinType ? coinSchedules(q) : [{ ...schedule(), developer: null }], next: null });
  } },
  {
    method: "GET", path: "/api/vesting/:scheduleId",
    handle: ({ params }) => params.scheduleId === SCHEDULE_ID ? json({ now_ms: Date.now(), schedule: schedule(), events: [] } satisfies VestingDetail) : missing(),
  },
  { method: "GET", path: "/api/social/me/vesting", handle: signedIn(() => json(checked(walletVestingSchedulesSchema, { wallet: VIEWER.address, schedules: [schedule()] }))) },
  // The browser's own read, and the page's while it renders.
  { method: "GET", path: "/api/social/presales/:presaleId", handle: sale },
  { method: "GET", path: "/internal/public-read/api/v1/presales/:presaleId", handle: sale },
  { method: "GET", path: COIN_NAME_READ_PATH, handle: () => json(checked(coinNameRead, { sale: null, offer: null, name: null })) },
  { method: "GET", path: PROMOTIONS_PATH, handle: () => json(checked(promotionsList, { promotions: [], offer: null })) },
  { method: "GET", path: PROMOTION_READ_PATH, handle: () => json(checked(promotionRead, { ends_at_ms: null, offer: null })) },
  {
    method: "GET", path: "/api/social/wallets/:address",
    handle: ({ params }) => json(checked(socialWalletPageSchema, { address: params.address, callsign: null, ...(params.address === VIEWER.address ? ownCoin() : { pnl: checked(socialPnlSchema, PNL), coins: [] }) })),
  },
  {
    method: "GET", path: "/api/social/wallets/:address/trades", handle: ({ params, url }) => json(checked(walletTradesSchema, {
      address: params.address, scope: "indexed_blast_trades", next: null,
      market_through: url.searchParams.get("through") ?? "100", receipts_through: url.searchParams.get("through") ?? "100",
      ...(url.searchParams.get("coin") ? coinTrades(url.searchParams.get("coin")!) : { trades: ["MOON", "SUPERLONGTICKER", "PICO"].map((symbol, at) => walletTrade(at, symbol)) }),
    })),
  },
  {
    method: "GET", path: "/api/social/wallets/:address/routed-trades", handle({ params, url }) {
      const page = { address: params.address, trades: [], skipped: 0, next: null };
      const through = url.searchParams.get("history");
      return through === null ? json(checked(routedTradesSchema, { ...page, scope: "single_router_receipts" }))
        : json(checked(routedHistorySchema, { ...page, scope: "single_router_history", through: Number(through) }));
    },
  },
  {
    method: "GET", path: WEEK_TRADERS_PATH, handle: () => json(checked(weekTradersSchema, {
      window: "7d", as_of_ms: Date.now(), traders: WEEK_TRADERS.map(([callsign, display_name, pnl_usd]) => ({
        actor: { type: "account", callsign, display_name, avatar_url: null, x_handle: null, path: `/@${callsign}`, verified: callsign === "mika" }, followers: 0, pnl_usd,
      })),
    })),
  },
  {
    method: "GET", path: "/api/social/home/traders", handle: ({ url }) => json(checked(homeTradersPageSchema, {
      window: url.searchParams.get("window") ?? "24h", clock_ms: Date.now(), traders: [], as_of: asOf(), search: url.searchParams.get("q") ?? "",
      page: Number(url.searchParams.get("page") ?? 1), limit: Number(url.searchParams.get("limit") ?? 25), total: 0, global_total: 0,
    })),
  },
  {
    method: "GET", path: SOCIAL_PORTFOLIO_POSITION_PATH, handle: signedIn(({ url }) => json(checked(socialPortfolioPositionSchema, {
      coin_type: url.searchParams.get("coin"), wallet_sync: PNL.wallet_sync, balance: "0", wallets: [], basis_usd: null, basis_complete: true, pnl_usd: null, pnl_multiple: null,
    }))),
  },
  { method: "GET", path: SOCIAL_CREATE_DRAFTS_PATH, handle: signedIn(() => json(checked(createDraftPageSchema, { items: [], next_cursor: null }))) },
  { method: "GET", path: SOCIAL_WATCHLIST_PATH, handle: signedIn(() => json(checked(socialWatchlistPageSchema, { items: [], total: 0, next_cursor: null, as_of: asOf() }))) },
  { method: "GET", path: SOCIAL_REWARDS_PATH, handle: signedIn(() => json(checked(socialRewardsResponseSchema, { coins: [], payouts: [], next_cursor: null }))) },
  { method: "POST", path: HISTORY_API, handle: signedIn(() => json(checked(savedSchema, { saved: true }))) },
  { method: "POST", path: "/api/launchpad/telemetry", handle: () => new Response(null, { status: 204 }) },
];
