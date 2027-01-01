/**
 * The stub's social reads around Home: card identities, notifications, follows, settings, portfolio, the
 * phone Home read, prices, search, trade coins and the feed. Every body is checked against the route's real
 * contract schema before it leaves (`checked`), and market figures come from the live Board.
 */
import { z } from "zod";

import { listedCoinSchema, LISTED_COINS_PATH } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { cardEditionForCrew } from "@blast/core/modules/mission-control/card-renderer/editions.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { parseCoinSummary } from "@blast/core/modules/launchpad-contract/coin.ts";
import { socialFollowingWalletsSchema } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import { cardIdentityCallsigns, cardIdentitySchema } from "@blast/core/modules/social/contracts/card-identity.ts";
import { socialFeedNewResponseSchema, socialFeedPageSchema } from "@blast/core/modules/social/contracts/feed.ts";
import { HOME_PAGE_DEFAULT, HOME_PAGE_MAX, isHomeV1Window, SOCIAL_HOME_ACTIVITY_STREAM_PATH } from "@blast/core/modules/social/contracts/home.ts";
import { homeActivityStreamReadSchema, homeCoinsPageReadSchema, homeFollowingReadSchema } from "@blast/core/modules/social/contracts/home-read-schemas.ts";
import { homeFollowingRequestSchema } from "@blast/core/modules/social/contracts/home-schemas.ts";
import { socialItemResponseSchema } from "@blast/core/modules/social/contracts/item-routes.ts";
import { socialFeedItemSchema, type FeedItem, type FeedItemAccountActor, type FeedItemPresale } from "@blast/core/modules/social/contracts/items.ts";
import { notificationIdSchema, socialNotificationUnreadNewestSchema, socialNotificationUnreadSchema, type SocialNotification } from "@blast/core/modules/social/contracts/notifications.ts";
import { PORTFOLIO_COINS_PAGE_SIZE, portfolioCoinPageSchema, socialPortfolioSchema } from "@blast/core/modules/social/contracts/portfolio.ts";
import { PRICE_MAX_POINTS, PRICE_WINDOWS, PRICE_WINDOW_MS, priceTierFor, socialPricesResponseSchema, type PriceWindow } from "@blast/core/modules/social/contracts/prices.ts";
import { normalizeSearchQuery, socialSearchResponseSchema } from "@blast/core/modules/social/contracts/search.ts";
import { DEFAULT_NOTIFICATION_PREFERENCES, SOCIAL_EXPLORERS, socialSettingsResponseSchema } from "@blast/core/modules/social/contracts/settings.ts";
import { socialSignalsSchema, type SocialSignals } from "@blast/core/modules/social/contracts/signals.ts";
import { socialTradeCoinPageSchema } from "@blast/core/modules/social/contracts/trades.ts";
import { socialViewerStateRequestSchema, socialViewerStateResponseSchema } from "@blast/core/modules/social/contracts/viewer-state.ts";
import { SOCIAL_WATCHLIST_ITEM_PREFIX, SOCIAL_WATCHLIST_KEYS_PATH, socialWatchlistKeysSchema } from "@blast/core/modules/social/contracts/watchlist.ts";

import { LISTED_COIN_ROWS } from "../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { wireProvenance } from "../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { BUSY_PEOPLE } from "./coin-market.ts";
import { COINS, LANES, launchIdOf, ONE_OF_EACH_KIND, VIEWER, type BoardCoin } from "./board.ts";
import type { Board, SentTrade } from "./home-read.ts";
import { json, sessionOf, unauthorized, type Route, type RouteRequest } from "./route.ts";

/** The body, once it passes the route's contract schema; otherwise a throw naming the first five issues. */
export function checked<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new Error(`stub body does not match its schema: ${JSON.stringify(parsed.error.issues.slice(0, 5))}`);
  return parsed.data;
}

const SUI_USD = 3.2;
const ATOMS = 10n ** 9n;
const asOf = () => ({ checkpoint: 100, timestamp_ms: Date.now() - 1_000, lag_ms: 1_000 });
const usd = (value: number) => value.toFixed(2);
const decimal = (value: number) => { const text = value.toFixed(12); return text.includes(".") ? text.replace(/0+$/, "").replace(/\.$/, "") : text; };
const coinHref = (coin: BoardCoin) => `/coin/${encodeURIComponent(coin.coinType)}`;
const bad = (parameter: string) => json({ error: { code: "invalid_parameter", parameter } }, 400);
export const signedIn = (handle: (r: RouteRequest) => Response | Promise<Response>) => (r: RouteRequest) => sessionOf(r) ? handle(r) : unauthorized();
/** A board coin's USD price per whole token, as the Home rows show it. */
const priceOf = (board: Board, coin: BoardCoin) => Number(board.row(coin.n, "1h").price_usd);

/** The accounts the viewer follows (search's suggestions too). */
const PEOPLE = [
  { callsign: "rho", display_name: "Rho", wallet: `0x${"8".repeat(63)}1` },
  { callsign: "nova_k", display_name: "Nova K", wallet: `0x${"8".repeat(63)}2` },
  { callsign: "sable", display_name: "Sable", wallet: `0x${"8".repeat(63)}3` },
] as const;
const actorOf = (i: number): FeedItemAccountActor => ({ type: "account", callsign: PEOPLE[i]!.callsign, display_name: PEOPLE[i]!.display_name, avatar_url: null, x_handle: null, verified: false, path: `/@${PEOPLE[i]!.callsign}` });

/** The day's trades before a spec sends its own: a wallet with no account, then the people the viewer follows. */
const EARLIER: readonly Readonly<{ symbol: string; side: "buy" | "sell"; usd: number; by: number | null; minutes: number }>[] = [
  { symbol: "MOON", side: "buy", usd: 42, by: 0, minutes: 2 },
  { symbol: "STONE", side: "buy", usd: 118, by: null, minutes: 9 },
  { symbol: "SNOW", side: "sell", usd: 1_180, by: 1, minutes: 18 },
  { symbol: "AUG", side: "buy", usd: 64, by: 2, minutes: 23 },
  { symbol: "STONE", side: "sell", usd: 7.5, by: null, minutes: 64 },
  { symbol: "AUG", side: "buy", usd: 310, by: 1, minutes: 190 },
  { symbol: "MOON", side: "sell", usd: 25, by: null, minutes: 410 },
  { symbol: "SNOW", side: "buy", usd: 88, by: 0, minutes: 900 },
];

function streamPage(board: Board, marketCaps: boolean) {
  const now = Date.now();
  const earlier = EARLIER.map(({ symbol, side, usd: worth, by, minutes }, i): SentTrade => ({
    id: `${90 - i}:0:${i}:0`, n: board.bySymbol(symbol).n, side, sui: worth / SUI_USD, usd: worth,
    actor: by === null ? `0x${"6".repeat(63)}${i}` : PEOPLE[by]!.wallet, atMs: now - minutes * 60_000,
  }));
  // The indexer records a market cap with a trade; one that lands here has none yet.
  const recorded = new Set(earlier.map(({ id }) => id));
  return checked(homeActivityStreamReadSchema, {
    window: "24h", from_ms: now - 86_400_000, to_ms: now, clock_ms: now, next_cursor: null, as_of: asOf(),
    events: [...board.trades, ...earlier].slice(0, 50).map(({ id, n, side, sui, usd: worth, actor, atMs }) => {
      const coin = board.coins.get(n)!;
      const row = board.row(n, "24h");
      const person = PEOPLE.findIndex(({ wallet }) => wallet === actor);
      return {
        activity_id: id, entry_id: `a:${id}`, kind: side === "buy" ? "trade_buy" : "trade_sell", occurred_at_ms: atMs, digest: null,
        quote: { quote_type: SUI_COIN_TYPE, quote_symbol: "SUI", quote_decimals: 9, atoms: String(Math.round(sui * 1e9)), usd: usd(worth), usd_complete: true },
        tokens: String(BigInt(Math.round(worth / priceOf(board, coin))) * ATOMS), refund: null, has_why: false,
        actor: person < 0 ? { type: "address", address: actor, short: `${actor.slice(0, 6)}…${actor.slice(-4)}` } : actorOf(person),
        coin: {
          chain: "sui", network: "mainnet", coin_type: coin.coinType, presale_id: row.presale_id, lifecycle: row.lifecycle,
          decimals: row.decimals, symbol: coin.symbol, name: coin.name, icon_url: row.icon_url,
        },
        ...(marketCaps && recorded.has(id) && row.market_cap_usd && { market_cap_usd: row.market_cap_usd }),
      };
    }),
  });
}

let unread = new Set(["101", "102", "103"]);
let portfolioEmpty = false;
let portfolioDust = false;
export const rocketed = new Set<string>();
/** Back to three unread notifications, no viewer rockets and a held portfolio. */
export function resetReads(): void { unread = new Set(["101", "102", "103"]); rocketed.clear(); portfolioEmpty = false; portfolioDust = false; }
export function setPortfolioEmpty(on: boolean): void { portfolioEmpty = on; }
export function setPortfolioDust(on: boolean): void { portfolioDust = on; }

const unreadBody = (newest: boolean) => newest
  ? checked(socialNotificationUnreadNewestSchema, { unread_count: unread.size, newest_unread_id: [...unread].sort().at(-1) ?? null })
  : checked(socialNotificationUnreadSchema, { unread_count: unread.size });

/** The bell's three as the Signals page has them: Rho's buys of STONE, Snowball on its DEX and a call that paid off. */
function signals(): SocialSignals {
  const now = Date.now();
  const at = (minutes: number) => now - minutes * 60_000;
  const coinOf = ({ coinType, name, symbol }: BoardCoin) => ({ coin_key: coinType.split("::")[0]!, coin_type: coinType, name, symbol, icon_url: "" });
  const note = (id: string, kind: SocialNotification["kind"], title: string, sub: string, minutes: number, coin: BoardCoin): SocialNotification =>
    ({ id, kind, title, sub, occurred_at_ms: at(minutes), read: !unread.has(id), href: coinHref(coin), presale: null, actor: null, coin: coinOf(coin) });
  const rho = PEOPLE[0];
  const bought = { trades: 3, usd: "120", price_usd: "0.001", first_ms: at(40), last_ms: at(9), new: unread.has("102") };
  return {
    from_ms: at(40), next_cursor: null, read_through: "103",
    trades: [{ side: "buy", coin: coinOf(COINS.STONE!), ...bought, people: [{ account: { callsign: rho.callsign, display_name: rho.display_name, avatar_url: null, verified: false }, role: null, ...bought }] }],
    bonding: [{ note: note("103", "graduated", "Snowball graduated", "Now trading on Bluefin", 2, COINS.SNOW!), new: unread.has("103"), curve: null }],
    presales: [], payouts: [note("101", "call_up", "Paper Moon is up 50% since your call", "You bought 1 SUI of Paper Moon", 30, COINS.MOON!)], moves: [],
  };
}

/** The holdings: whole tokens and what they cost, valued at the board's price now. */
const HOLDINGS = [["MOON", 2_000_000, 12], ["SNOW", 500_000, 20], ["AUG", 300_000, 50]] as const;
/** Coins worth a few cents, only when a spec asks for them. */
const DUST = [["STONE", 0.07], ["VELA", 0.06], ["SUN", 0.04]] as const;
const CASH = { sui: 140.1, usdc: 25 };
function holdings(board: Board) {
  if (portfolioEmpty) return [];
  const dust = portfolioDust ? DUST.map(([symbol, worth]) => [symbol, Math.ceil(worth / priceOf(board, board.bySymbol(symbol))), 1] as const) : [];
  return [...HOLDINGS, ...dust].map(([symbol, tokens, basis]) => {
    const coin = board.bySymbol(symbol);
    const value = tokens * priceOf(board, coin);
    return { coin, tokens, basis, value, change: board.stats.get(coin.n)!.change };
  });
}

/** What the viewer holds, on the own page and on the public profile. */
function portfolio(r: RouteRequest) {
  const held = holdings(r.live.board);
  const sui = portfolioEmpty ? 0 : CASH.sui, usdc = portfolioEmpty ? 0 : CASH.usdc;
  const coins = held.sort((a, b) => b.value - a.value).map(({ coin, tokens, basis, value }) => ({
    coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: 9, icon_url: null, presale_id: null, balance: String(BigInt(tokens) * ATOMS),
    value_usd: usd(value), basis_usd: usd(basis), basis_usd_exact: String(basis), basis_complete: true, pnl_usd: usd(value - basis), pnl_multiple: (value / basis).toFixed(4),
  }));
  const value = held.reduce((sum, h) => sum + h.value, 0);
  const before = held.reduce((sum, h) => sum + h.value / (1 + h.change / 10_000), 0);
  const day = held.length ? { usd: Number((value - before).toFixed(2)), pct: Number(((value / before - 1) * 100).toFixed(2)) } : null;
  const startingTotal = before + sui * SUI_USD + usdc;
  const move24h = day && { usd: day.usd, pct: Number((day.usd / startingTotal * 100).toFixed(2)) };
  const summary = r.url.searchParams.get("view") === "summary";
  return json(checked(socialPortfolioSchema, {
    ...(summary ? { coin_summary: { value_usd: usd(value), has_priced_holdings: held.length > 0, known_value_usd: usd(value), today: day, ...(r.url.searchParams.get("move_24h") === "1" ? { move_24h: move24h } : {}) } } : {}),
    wallet_sync: { status: "ready", checkpoint: "100", as_of_ms: Date.now() - 1_000 },
    balances: { sui: { atoms: String(BigInt(Math.round(sui * 1e9))), usd: usd(sui * SUI_USD) }, usdc: { atoms: String(usdc * 1e6), usd: usd(usdc) } },
    positions: [], commitments: { committed_usd: "0.00", claimable_usd: "0.00" }, coins: summary ? [] : coins, vesting: { has_schedule: false, href: null },
    totals: { people: 0, volume_usd: "0.00" }, trend: { days: 30, points: [], change_bps: null }, prices_as_of_ms: Date.now() - 5_000, unavailable: [],
  }));
}

/**
 * Net, Top 10 and Dev, as `trader_stats=1` answers them.
 *
 * One figure per lane rather than one for the board, because the panels that read these exist to
 * tell the three apart: a coin on its curve is held by few and its launcher still holds a lot, a
 * graduated one has spread out. A board where every coin reads the same cannot show that a check
 * ever fails, so the lane picks the numbers and the graduating lane is the one whose dev has sold.
 */
function traderStats(coin: BoardCoin, s: { change: number; vol: number }) {
  const top10 = { new: 6_500, graduating: 3_800, graduated: 1_500 }[coin.lane];
  const net = usd(s.vol);
  return {
    top10_bps: top10,
    // A sale's coin has no launcher, so it has no dev to report; a launch coin does.
    dev: coin.presale ? null : { bps: coin.lane === "graduated" ? 120 : 850, sold: coin.lane === "graduating" },
    net_usd: s.change >= 0 ? net : `-${net}`,
    net_as_of_ms: Date.now() - 5_000,
  };
}

/** A Board row as `/api/social/home` answers it: the app Home's own row, minus its app-only fields, plus the asked-for details. */
const APP_ONLY = ["market_cap_usd", "volume_usd", "last_trade_ms", "last_trade", "progress_bps", "known_deployer", "hot", "links"] as const;
export function homeCoin(board: Board, coin: BoardCoin, window: string, url: URL) {
  const row: Record<string, unknown> = { ...board.row(coin.n, window, url.searchParams.get("live_metrics") === "1") };
  const s = board.stats.get(coin.n)!;
  for (const key of APP_ONLY) delete row[key];
  const on = (name: string) => url.searchParams.get(name) === "1";
  if (!on("curve")) { delete row.curve; delete row.graduated_ms; }
  if (!on("live_inputs")) delete row.live_inputs;
  if (!on("live_metrics")) delete row.pool_key;
  if (on("mobile_market")) row.mobile_market = { market_cap_usd: usd(s.cap), change_1h_bps: s.change };
  // Only a coin with a pool has DEX volume. Home sends a filling curve none at all -- not a zero --
  // so the day's figure falls back to the trades the curve itself recorded. Sending "0" instead made
  // a bonding coin read "24h volume $0" beside a pressure bar built from that window's dollars.
  if (on("dex_volume") && coin.lane === "graduated") {
    const dex = usd(s.vol);
    row.dex_volume = { usd: dex, usd_complete: true, venues: { cetus: { usd: dex, usd_complete: true }, bluefin: { usd: "0", usd_complete: true } } };
  }
  if (on("trader_stats")) row.trader_stats = traderStats(coin, s);
  return row;
}

/** Every lane's coins, interleaved (New, Graduating, Graduated, New, ...), so any page holds each kind. */
function boardOrder(board: Board): BoardCoin[] {
  const longest = Math.max(...LANES.map((lane) => board.lanes[lane].length));
  return Array.from({ length: longest }, (_, i) => LANES.map((lane) => board.lanes[lane][i])).flat()
    .filter((n): n is number => n !== undefined).map((n) => board.coins.get(n)!);
}

function pricePresale(board: Board, coin: BoardCoin): FeedItemPresale {
  const graduated = coin.lane === "graduated";
  const price = priceOf(board, coin);
  const born = board.born.get(coin.n)!;
  return {
    presale_id: launchIdOf(coin.n), symbol: coin.symbol, name: coin.name, icon_url: "", lifecycle: graduated ? "migrated" : "open", decimals: 9, venue: "cetus",
    start_ms: born, end_ms: born + 86_400_000, raise_target: "1000000000000", raised: String(Math.round(board.stats.get(coin.n)!.progress / 10_000 * 1_000) * 1_000_000_000),
    participants: board.stats.get(coin.n)!.holders, quote_symbol: "SUI", quote_decimals: 9, quote_usd: decimal(SUI_USD), coin_type: coin.coinType,
    market: graduated ? { presale_price_usd: decimal(price / 2), price_usd: decimal(price), price_as_of_ms: Date.now() - 5_000, multiple: "2.0000" } : null,
  };
}

function feedItems(board: Board): FeedItem[] {
  const now = Date.now();
  const item = (cp: number, i: number, symbol: string, kind: string, sui: number, minutes: number, extra: Partial<FeedItem>): FeedItem => {
    const coin = board.bySymbol(symbol);
    const entry = `a:${cp}:1:0:0`;
    return {
      entry_id: entry, kind, occurred_at_ms: now - minutes * 60_000, presale: pricePresale(board, coin), actor: actorOf(i),
      amounts: { quote: String(BigInt(Math.round(sui * 1e9))), quote_symbol: "SUI", quote_decimals: 9, usd: usd(sui * SUI_USD), tokens: String(BigInt(Math.round(sui * SUI_USD / priceOf(board, coin))) * ATOMS), quote_refund: null },
      digest: `${cp}Fq`.padEnd(44, "1"), milestone_value: null, presale_post: false, big: false, why: null,
      reactions: { rocket: 3 + i + (rocketed.has(entry) ? 1 : 0) }, through: { people: 0, volume_usd: "0.00" },
      do_the_same: { kind: "buy", enabled: true, label: "Buy too", href: null }, call: false, backers: null, ...extra,
    };
  };
  return [
    item(1003, 0, "MOON", "trade_buy", 5, 3, {}),
    item(1002, 1, "AUG", "presale_commit", 20, 40, { call: true, big: true, do_the_same: null, why: { why_id: "00000000-0000-4000-8000-0000000e2e02", text: "August graduated clean. Holding for the next leg." } }),
    item(1001, 2, "SNOW", "trade_buy", 12.5, 75, {}),
  ];
}

/** SUI and USDC as trade coins, when the term names them. */
const CASH_COINS = [
  { coin_type: SUI_COIN_TYPE, symbol: "SUI", name: "Sui", decimals: 9, icon_url: null, usd_price: decimal(SUI_USD), presale_id: null },
  { coin_type: USDC_COIN_TYPE, symbol: "USDC", name: "USD Coin", decimals: 6, icon_url: null, usd_price: "1", presale_id: null },
] as const;

const marketProvenance = () => ({ ...wireProvenance(Date.now(), 1_000), network: "mainnet" });

/** Swap resolves the route from the current pool before requesting a quote. */
function coinMarketSummary({ live, params }: RouteRequest): Response {
  const coin = [...live.board.coins.values()].find((entry) => entry.coinType === params.coinType);
  if (!coin) return json({ error: { code: "not_found", message: "Unknown market" } }, 404);
  const venue = coin.presale?.venue ?? (coin.lane === "graduated" ? "cetus" : "blast_curve");
  const pool = `${venue}:${launchIdOf(coin.n)}`;
  const window = { volume_quote: "0", volume_usd: null, buys: 0, sells: 0, trades: 0 };
  const body = {
    provenance: marketProvenance(),
    coin: coin.coinType,
    current_pool: pool,
    pools: [pool],
    decimals: "9",
    quote_decimals: "9",
    creator: null,
    creator_source: null,
    supply: "1000000000000000000",
    market_cap: null,
    holders: live.board.stats.get(coin.n)!.holders,
    windows: { "24h": window, all: window },
  };
  parseCoinSummary(body, coin.coinType);
  return json(body);
}

export function readRoutes(): Route[] {
  return [
    { method: "GET", path: LISTED_COINS_PATH, handle: () => json({ coins: checked(z.array(listedCoinSchema), LISTED_COIN_ROWS) }) },
    { method: "GET", path: "/internal/public-read/api/v1/market/coins/:coinType", handle: coinMarketSummary },
    { method: "GET", path: "/internal/public-read/api/v1/market/status", handle: () => json({ provenance: marketProvenance() }) },
    // Card identities: the viewer has crew 7's card, everyone else none.
    {
      method: "GET", path: "/api/social/card-identities", handle(r) {
        const callsigns = cardIdentityCallsigns(r.url);
        if (!callsigns) return bad("callsigns");
        const body = Object.fromEntries(callsigns.map((c) => [c, c === VIEWER.callsign ? { crew: 7, edition: cardEditionForCrew(7), published_card_id: null } : null]));
        return json(checked(z.record(z.string(), cardIdentitySchema.nullable()), body));
      },
    },
    // The bell and its Signals page: three (a graduation, a buy, a call), read state kept here until `resetReads`.
    { method: "GET", path: "/api/social/me/notifications/unread", handle: signedIn((r) => json(unreadBody(r.url.searchParams.get("newest") === "1"))) },
    { method: "GET", path: "/api/social/me/signals", handle: signedIn(() => json(checked(socialSignalsSchema, signals()))) },
    {
      method: "POST", path: "/api/social/me/notifications/read", handle: signedIn(async (r) => {
        const { through } = await r.request.json().catch(() => ({})) as { through?: string };
        if (through !== undefined && !notificationIdSchema.safeParse(through).success) return bad("through");
        for (const id of [...unread]) if (through === undefined || BigInt(id) <= BigInt(through)) unread.delete(id);
        return json(unreadBody(false));
      }),
    },
    {
      method: "POST", path: "/api/social/me/notifications/:id/read", handle: signedIn((r) => {
        if (!notificationIdSchema.safeParse(r.params.id).success) return bad("id");
        unread.delete(r.params.id!);
        return json(unreadBody(false));
      }),
    },
    { method: "GET", path: SOCIAL_HOME_ACTIVITY_STREAM_PATH, handle: (r) => json(streamPage(r.live.board, r.url.searchParams.get("market_caps") === "1")) },
    // The viewer follows no coin: Following then holds only what the people below bought.
    { method: "GET", path: SOCIAL_WATCHLIST_KEYS_PATH, handle: signedIn(() => json(checked(socialWatchlistKeysSchema, { keys: [] }))) },
    // A press on a coin's follow button is kept by the page alone, so one spec's coins never reach another's.
    ...(["PUT", "DELETE"] as const).map((method) => ({ method, path: `${SOCIAL_WATCHLIST_ITEM_PREFIX}:key`, handle: signedIn(() => new Response(null, { status: 204 })) })),
    // Follows: the viewer follows rho, nova_k and sable; Following lists the coins they bought (MOON, SNOW, AUG).
    {
      method: "GET", path: "/api/social/me/following/wallets",
      // The people come with the wallets, so the tape names their trade as it lands.
      handle: signedIn(() => json(checked(socialFollowingWalletsSchema, {
        wallets: PEOPLE.map((person) => person.wallet),
        people: PEOPLE.map((person, at) => ({ wallet: person.wallet, actor: actorOf(at) })),
      }))),
    },
    {
      method: "POST", path: "/api/social/me/home/following", handle: signedIn(async (r) => {
        const request = homeFollowingRequestSchema.safeParse(await r.request.json().catch(() => null));
        if (!request.success) return bad("body");
        const { board } = r.live;
        const data = request.data;
        const base = { mode: data.mode, window: data.window, clock_ms: Date.now(), as_of: asOf() };
        const coins = Object.values(ONE_OF_EACH_KIND).map((s) => homeCoin(board, board.bySymbol(s), data.window, r.url));
        const totals = Object.fromEntries(Object.entries(coins[0]!.activity as object).filter(([key]) => key !== "preview"));
        const body = data.mode === "coins" ? { ...base, following: PEOPLE.length, coins, next_cursor: null, page: 1, pages: 1, total: coins.length }
          : data.mode === "preview" ? { ...base, previews: Object.fromEntries(coins.filter((c) => data.presale_ids.includes(String(c.coin_type))).map((c) => [c.coin_type, c.activity])) }
          : data.mode === "thread" ? { ...base, presale_id: data.presale_id, participants: [], totals, next_cursor: null }
          : { ...base, events: [] };
        return json(checked(homeFollowingReadSchema, body));
      }),
    },
    // Settings: public, the first explorer, sound on, every notification switch on.
    {
      method: "GET", path: "/api/social/me/settings", handle: signedIn(() => json(checked(socialSettingsResponseSchema, {
        privacy: "public", sharing_since_ms: null, commit_too_coin_type: null, public_portfolio: true, explorer: SOCIAL_EXPLORERS[0], sound: true,
        blast_mode_confirm_actions: true, notifications: DEFAULT_NOTIFICATION_PREFERENCES,
      }))),
    },
    // Portfolio: MOON, SNOW, AUG with cost basis, 140.1 SUI and 25 USDC, valued at the board's prices (`setPortfolioEmpty` empties it).
    // `view=summary` answers the same coins without cost basis, as the backend does (NO_COST_BASIS). A known cost carries
    // its exact figure, as the backend sends it for `basis_exact=1`: the percent reads only from that.
    { method: "GET", path: "/api/social/me/portfolio", handle: signedIn(portfolio) },
    { method: "GET", path: `/api/social/profiles/${VIEWER.callsign}/portfolio`, handle: portfolio },
    {
      method: "GET", path: "/api/social/me/portfolio/coins", handle: signedIn((r) => {
        const q = (r.url.searchParams.get("q") ?? "").toLowerCase();
        const cash = (i: 0 | 1, atoms: bigint, value: number) => ({ value, row: { coin_type: CASH_COINS[i].coin_type, symbol: CASH_COINS[i].symbol, name: CASH_COINS[i].name, decimals: CASH_COINS[i].decimals, icon_url: null, presale_id: null, balance: String(atoms), value_usd: usd(value) } });
        const rows = [
          ...holdings(r.live.board).map(({ coin, tokens, value }) => ({ value, row: { coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, decimals: 9, icon_url: null, presale_id: null, launch_id: launchIdOf(coin.n), balance: String(BigInt(tokens) * ATOMS), value_usd: usd(value) } })),
          ...(portfolioEmpty ? [] : [cash(0, BigInt(Math.round(CASH.sui * 1e9)), CASH.sui * SUI_USD), cash(1, BigInt(CASH.usdc * 1e6), CASH.usdc)]),
        ].filter(({ row }) => !q || `${row.name} ${row.symbol} ${row.coin_type}`.toLowerCase().includes(q)).sort((a, b) => b.value - a.value).map(({ row }) => row);
        const pages = Math.max(1, Math.ceil(rows.length / PORTFOLIO_COINS_PAGE_SIZE));
        const page = Math.min(pages, Math.max(1, Number(r.url.searchParams.get("page")) || 1));
        return json(checked(portfolioCoinPageSchema, { coins: rows.slice((page - 1) * PORTFOLIO_COINS_PAGE_SIZE, page * PORTFOLIO_COINS_PAGE_SIZE), total: rows.length, page, page_size: PORTFOLIO_COINS_PAGE_SIZE, wallet_has_coins: rows.length > 0 }));
      }),
    },
    // The phone Home read: the desktop Board's rows (same cap, change, progress), every lane interleaved, paged by `limit` and `page`.
    {
      method: "GET", path: "/api/social/home", handle(r) {
        const window = r.url.searchParams.get("window") ?? "24h";
        if (!isHomeV1Window(window)) return bad("window");
        const limit = Number(r.url.searchParams.get("limit") ?? HOME_PAGE_DEFAULT);
        if (!Number.isInteger(limit) || limit < 1 || limit > HOME_PAGE_MAX) return bad("limit");
        // `held`: the most held first, and no curve still filling, as the server's holder order has it.
        const { board } = r.live;
        const all = r.url.searchParams.get("sort") !== "held" ? boardOrder(board)
          : boardOrder(board).filter((coin) => coin.lane === "graduated").toSorted((a, b) => board.stats.get(b.n)!.holders - board.stats.get(a.n)!.holders);
        const pages = Math.max(1, Math.ceil(all.length / limit));
        const page = Math.min(pages, Math.max(1, Number(r.url.searchParams.get("page")) || 1));
        return json(checked(homeCoinsPageReadSchema, {
          coins: all.slice((page - 1) * limit, page * limit).map((coin) => homeCoin(r.live.board, coin, window, r.url)), next_cursor: null, window, clock_ms: Date.now(), as_of: asOf(),
          page, pages, total: all.length, ...(r.url.searchParams.get("ranked") === "1" ? { ranked: all.length } : {}), ...(r.url.searchParams.has("recent_buys") ? { recent_buys: [] } : {}),
        }));
      },
    },
    // Prices (the first-party public read): SUI 3.20, USDC 1, and any board coin at its Home price and change.
    {
      method: "GET", path: "/internal/public-read/api/v1/prices", handle(r) {
        const window = (r.url.searchParams.get("window") ?? "24h") as PriceWindow;
        if (!PRICE_WINDOWS.includes(window)) return bad("window");
        const now = Date.now();
        const from = now - (window === "launch" ? PRICE_WINDOW_MS["30d"] : PRICE_WINDOW_MS[window]);
        const history = (coinType: string, price: number, changeBps: number) => {
          const before = price / (1 + changeBps / 10_000);
          // Give full-resolution daily chart reads hourly samples.
          const points = [[from, decimal(before)]];
          if (window === "24h" && r.url.searchParams.get("points") === String(PRICE_MAX_POINTS)) {
            for (let hour = 1; hour < 24; hour++) points.push([from + hour * 3_600_000, decimal(price)]);
          }
          points.push([now - 5_000, decimal(price)]);
          return { presale_id: null, coin_type: coinType, tier: priceTierFor(now - from), from_ms: from, points, price_usd: decimal(price), price_24h_usd: decimal(before), change_24h_bps: changeBps, day_open_usd: decimal(before), day_open_ms: now - (now % 86_400_000), price_as_of_ms: now - 5_000 };
        };
        const prices = r.url.searchParams.getAll("coin").flatMap((type) => {
          if (/::sui::SUI$/.test(type) && /^0x0*2::/.test(type)) return [history(type, SUI_USD, 120)];
          if (type === USDC_COIN_TYPE) return [history(type, 1, 0)];
          const coin = [...r.live.board.coins.values()].find((c) => c.coinType === type);
          return coin ? [history(type, priceOf(r.live.board, coin), r.live.board.stats.get(coin.n)!.change)] : [];
        });
        return json(checked(socialPricesResponseSchema, { window, clock_ms: now, prices, as_of: asOf() }));
      },
    },
    // Search: the viewer's follows by callsign or name; without a term, all three.
    {
      method: "GET", path: "/api/social/search", handle(r) {
        const q = normalizeSearchQuery(r.url.searchParams.get("q") ?? "");
        if (q === null) return bad("q");
        const people = [...PEOPLE, ...(q ? [...BUSY_PEOPLE.values()] : []).map(({ callsign }) => ({ callsign, display_name: callsign }))].filter((p) => !q || p.callsign.includes(q) || p.display_name.toLowerCase().includes(q)).map(({ callsign, display_name }) => ({ callsign, display_name, avatar_url: null, verified: false })).slice(0, 6);
        return json(checked(socialSearchResponseSchema, { query: q, presales: [], people, as_of: asOf() }));
      },
    },
    // Trade coins: board coins whose ticker or name holds `q`, and SUI and USDC when it names them; ordered by ticker.
    {
      method: "GET", path: "/api/social/trades/coins", handle(r) {
        const q = (r.url.searchParams.get("q") ?? "").trim().replace(/^\$/, "").toLowerCase();
        const limit = Number(r.url.searchParams.get("limit") ?? 50);
        if (!Number.isInteger(limit) || limit < 1 || limit > 50) return bad("limit");
        const offset = Number(r.url.searchParams.get("cursor") ?? 0);
        if (!Number.isInteger(offset) || offset < 0) return bad("cursor");
        const launch = r.url.searchParams.get("include_launch") === "1";
        const board = r.live.board;
        const matches = (symbol: string, name: string) => !q || symbol.toLowerCase().includes(q) || name.toLowerCase().includes(q);
        const coins = [
          ...[...board.coins.values()].filter((c) => matches(c.symbol, c.name)).map((c) => ({
            coin_type: c.coinType, symbol: c.symbol, name: c.name, decimals: 9, icon_url: board.row(c.n, "1h").icon_url, usd_price: decimal(priceOf(board, c)), presale_id: c.presale?.presaleId ?? null,
            quote_symbol: "SUI", quote_type: SUI_COIN_TYPE, ...(launch && !c.presale ? { launch_id: launchIdOf(c.n) } : {}),
          })),
          ...CASH_COINS.filter((c) => q && matches(c.symbol, c.name)),
        ].sort((a, b) => a.symbol.localeCompare(b.symbol));
        return json(checked(socialTradeCoinPageSchema, { coins: coins.slice(offset, offset + limit), next_cursor: offset + limit < coins.length ? String(offset + limit) : null }));
      },
    },
    // Feed: Rho's buy of MOON, Nova K's call on AUG, Sable's buy of SNOW; nothing newer; rockets counted here.
    { method: "GET", path: "/api/social/feed", handle: (r) => json(checked(socialFeedPageSchema, { items: r.url.searchParams.get("cursor") ? [] : feedItems(r.live.board), next_cursor: null, as_of: asOf() })) },
    {
      method: "GET", path: "/api/social/feed/new", handle(r) {
        const since = r.url.searchParams.get("since");
        if (!since || !/^(0|[1-9][0-9]*)$/.test(since)) return bad("since");
        return json(checked(socialFeedNewResponseSchema, { count: 0, more: false, actors: [], as_of: asOf() }));
      },
    },
    {
      method: "GET", path: "/api/social/items/:entry_id", handle({ live, params }) {
        const item = feedItems(live.board).find(({ entry_id }) => entry_id === params.entry_id);
        return item ? json(checked(socialItemResponseSchema, { item, as_of: asOf() })) : json({ error: { code: "not_found", message: "Unknown post" } }, 404);
      },
    },
    ...(["PUT", "DELETE"] as const).map((method): Route => ({
      method, path: "/api/social/items/:entry_id/reactions/rocket", handle: signedIn((r) => {
        const parsed = socialFeedItemSchema.shape.entry_id.safeParse(r.params.entry_id);
        if (!parsed.success) return bad("entry_id");
        const entry = parsed.data;
        if (method === "PUT") rocketed.add(entry); else rocketed.delete(entry);
        return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
      }),
    })),
    // Viewer state: the viewer's rockets (above); follows no account or presale, no followed backers, nobody follows back.
    {
      method: "POST", path: "/api/social/viewer-state", handle: signedIn(async (r) => {
        const parsed = socialViewerStateRequestSchema.safeParse(await r.request.json().catch(() => null));
        if (!parsed.success) return json({ error: { code: "invalid_request" } }, 400);
        const ask = parsed.data;
        const each = <T>(ids: readonly string[] | undefined, value: (id: string) => T) => Object.fromEntries((ids ?? []).map((id) => [id, value(id)]));
        return json(checked(socialViewerStateResponseSchema, {
          reactions: each(ask.entry_ids, (id) => (rocketed.has(id) ? ["rocket"] : [])),
          follows: { accounts: each(ask.callsigns, () => false), presales: each(ask.presale_ids, () => false) },
          backers: each(ask.backers_of, () => ({ count: 0, accounts: [] })),
          follows_you: each(ask.follows_you, () => false),
          ...(ask.buyers_of ? { buyers: each(ask.buyers_of, () => ({ count: 0, accounts: [] })) } : {}),
        }));
      }),
    },
  ];
}
