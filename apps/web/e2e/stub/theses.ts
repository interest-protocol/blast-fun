/** Theses: what people wrote on board coins, and the viewer's own once posted. Top is the seed order; New is by time. */
import {
  THESIS_EVERY_MS, coinThesisEligibilitySchema, thesisCardSchema, thesisEntryId, thesisFeedSchema, thesisHoldingsSchema, thesisPostedSchema, thesisTurnSchema,
  type ThesisCard, type ThesisPosition,
} from "@blast/core/modules/social/contracts/coin-theses.ts";

import { COINS, VIEWER, type BoardCoin } from "./board.ts";
import type { Board } from "./home-read.ts";
import { checked, signedIn, rocketed } from "./reads.ts";
import { json, type Route } from "./route.ts";

const HOUR = 3_600_000;
/** Who, which coin, hours ago, the result since the post, likes, and what became of the position (null: private). */
type Seed = Readonly<{ callsign: string; name: string; symbol: string; hours: number; times: number; likes: number; text: string; position: ThesisPosition | null; /** In coins, then the profit in dollars and in basis points, as their own request answers. */ bag?: readonly [number, string | null, number | null] }>;
const SEEDS: readonly Seed[] = [
  { callsign: "mika", name: "Mika", symbol: "MOON", hours: 72, times: 3.4, likes: 41, text: "Fees keep climbing while the price goes nowhere. That gap closes.", position: { state: "holds" }, bag: [12_000_000, "812.50", 7_800] },
  { callsign: "aleks_whitfield", name: "Aleksandra Konstantinopoulou-Whitfield", symbol: "SNOW", hours: 26, times: 1.18, likes: 12, text: "Volume comes back on every dip and the team shipped staking on time. Holding until the pool doubles, then I take half off and let the rest ride for a year.", position: { state: "added", pct: 38 }, bag: [3_100_000, "-4.20", -610] },
  { callsign: "dizzy", name: "Dizzy", symbol: "AUG", hours: 9, times: 0.38, likes: 3, text: "Great team, quiet month.", position: { state: "sold", sold_at_ms: null }, bag: [0, "-31.40", -1_240] },
  { callsign: "reserved", name: "Reserved", symbol: "NIGHT", hours: 5, times: 0.97, likes: 0, text: "Not sharing my size on this one.", position: null },
  { callsign: "rho", name: "Rho", symbol: "MOON", hours: 2, times: 1.05, likes: 1, text: "Early.", position: { state: "moved" } },
];
/** More on one coin, for its own page. */
const ON_THE_COIN: readonly Seed[] = [
  { callsign: "mika", name: "Mika", symbol: "AUG", hours: 150, times: 2.6, likes: 12, text: "Volume dries up, holders don't leave. The team kept shipping through the whole downturn and the art still travels outside Sui. I'm adding on every dip.", position: { state: "sold_part", pct: 50 }, bag: [9_400_000, "812.50", 7_800] },
  { callsign: "rho", name: "Rho", symbol: "AUG", hours: 30, times: 0.99, likes: 4, text: "Cleanest chart on Sui.", position: { state: "holds" }, bag: [22_400_000, "3.10", 180] },
  { callsign: "reserved", name: "Reserved", symbol: "AUG", hours: 3, times: 1.02, likes: 0, text: "Not sharing my size on this one.", position: null },
];

let posted: ThesisCard[] = [];
let nextAtMs: number | null = null;
export function resetTheses(): void { posted = []; nextAtMs = null; }

const priceOf = (board: Board, coin: BoardCoin) => Number(board.row(coin.n, "24h").price_usd);
const text = (value: number) => value.toFixed(12);

/** What each author who shows a position did and has, by thesis id, which only the private read says: `card`'s ids, in the order of the longest list. */
const positions = () => Object.fromEntries([...[...SEEDS, ...ON_THE_COIN].map(({ position }, i) => [thesisIdOf(i + 1), position] as const), ...posted.map(({ thesis_id, position }) => [thesis_id, position] as const)].filter(([, position]) => position));
const holdings = () => Object.fromEntries([...SEEDS, ...ON_THE_COIN].flatMap(({ bag }, i) => bag ? [[thesisIdOf(i + 1), { balance_atoms: (BigInt(bag[0]) * 10n ** 9n).toString(), profit_usd: bag[1], profit_bps: bag[2] }]] : []));
const thesisIdOf = (id: number) => `00000000-0000-4000-8000-${String(id).padStart(12, "0")}`;

function card(board: Board, coin: BoardCoin, id: number, { callsign, name, times, ...seed }: Omit<Seed, "symbol" | "hours"> & Readonly<{ at: number }>): ThesisCard {
  const price = priceOf(board, coin);
  const thesisId = thesisIdOf(id);
  return checked(thesisCardSchema, {
    thesis_id: thesisId, text: seed.text, created_at_ms: seed.at, position: seed.position,
    author: { type: "account", callsign, display_name: name, avatar_url: null, x_handle: null, path: `/@${callsign}`, verified: callsign === "mika" },
    coin: { coin_type: coin.coinType, presale_id: coin.presale?.presaleId ?? null, symbol: coin.symbol, name: coin.name, icon_url: null, decimals: 9, price_usd: text(price), market_cap_usd: (price * 1e9).toFixed(2) },
    posted: { price_usd: text(price / times), market_cap_usd: (price * 1e9 / times).toFixed(2) },
    likes: seed.likes + (rocketed.has(thesisEntryId(thesisId)) ? 1 : 0),
  });
}

const cards = (board: Board, seeds = SEEDS) => [...posted, ...seeds.map(({ symbol, hours, ...seed }, i) => card(board, COINS[symbol]!, i + 1, { ...seed, position: null, at: Date.now() - hours * HOUR }))];
const coinOf = (coinType: string | null) => Object.values(COINS).find((coin) => coin.coinType === coinType);
const missing = () => json({ error: { code: "not_found", message: "No such coin." } }, 404);

export function thesisRoutes(): Route[] {
  return [
    {
      method: "GET", path: "/api/social/home/theses", handle({ url, live }) {
        const coin = url.searchParams.get("coin");
        if (coin !== null && !coinOf(coin)) return missing();
        const author = url.searchParams.get("author");
        const theses = cards(live.board, coin === null ? SEEDS : [...SEEDS, ...ON_THE_COIN]).filter((thesis) => (coin === null || thesis.coin.coin_type === coin) && (author === null || thesis.author.callsign === author));
        if (url.searchParams.get("feed") === "new") theses.sort((a, b) => b.created_at_ms - a.created_at_ms);
        else if (coin !== null) theses.sort((a, b) => b.likes - a.likes);
        const results = theses.map(({ coin: { price_usd }, posted }) => Number(price_usd) / Number(posted.price_usd));
        const record = { theses: results.length, up: results.filter((times) => times > 1).length, best: results.length ? text(Math.max(...results)) : null };
        return json(checked(thesisFeedSchema, { theses, next_cursor: null, ...(author === null ? {} : { record }) }));
      },
    },
    { method: "GET", path: "/api/social/home/theses/holdings", handle({ url }) {
      const asked = new Set(url.searchParams.get("theses")?.split(","));
      const of = <T>(all: Readonly<Record<string, T>>) => Object.fromEntries(Object.entries(all).filter(([id]) => asked.has(id)));
      return json(checked(thesisHoldingsSchema, { positions: of(positions()), holdings: url.searchParams.has("only") ? {} : of(holdings()) }), 200, { "cache-control": "private, no-store" });
    } },
    { method: "GET", path: "/api/social/me/home/theses", handle: signedIn(({ url, live }) => json(checked(thesisFeedSchema, { theses: cards(live.board).filter(({ author, coin }) => author.callsign === "rho" && (url.searchParams.get("coin") ?? coin.coin_type) === coin.coin_type), next_cursor: null }))) },
    {
      method: "GET", path: "/api/social/me/home/theses/eligibility", handle: signedIn(({ url, live }) => {
        const coinType = url.searchParams.get("coin");
        if (coinType === null) return json(checked(thesisTurnSchema, { next_at_ms: nextAtMs }));
        const coin = coinOf(coinType);
        if (!coin) return missing();
        return json(checked(coinThesisEligibilitySchema, { coin_type: coinType, eligible: true, reason: "holds", stamp: {
          position: "shared", eligibility: "holds", as_of_checkpoint: 100, as_of_ms: Date.now(), balance_atoms: "12400000000000000", decimals: 9, supply_atoms: "1000000000000000000",
          price_usd: text(priceOf(live.board, coin)), basis_complete: false, avg_entry_usd: null, bought_usd: null, sold_usd: null, realized_usd: null,
        } }));
      }),
    },
    {
      method: "POST", path: "/api/social/me/home/theses", handle: signedIn(async ({ request, live }) => {
        const body = await request.json() as Readonly<{ coin_type: string; text: string }>;
        const coin = coinOf(body.coin_type);
        if (!coin) return missing();
        const at = Date.now();
        if (nextAtMs !== null && nextAtMs > at) return json({ error: { code: "thesis_limit", message: "One thesis every 6 hours.", next_at_ms: nextAtMs } }, 429);
        const thesis = card(live.board, coin, 900 + posted.length, { callsign: VIEWER.callsign, name: VIEWER.displayName, times: 1, likes: 0, text: body.text, position: { state: "holds" }, at });
        posted = [thesis, ...posted];
        nextAtMs = at + THESIS_EVERY_MS;
        return json(checked(thesisPostedSchema, { thesis, next_at_ms: nextAtMs }), 201);
      }),
    },
    { method: "DELETE", path: "/api/social/me/home/theses/:thesis_id", handle: signedIn(({ params }) => {
      posted = posted.filter(({ thesis_id }) => thesis_id !== params.thesis_id);
      return new Response(null, { status: 204, headers: { "cache-control": "private, no-store" } });
    }) },
  ];
}
