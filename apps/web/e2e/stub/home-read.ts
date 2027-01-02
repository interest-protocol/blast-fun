/**
 * The stub's Home read (`GET /api/app/home`) and its live state: one mutable stats record per coin,
 * lane membership (seed rows plus coins a spec adds), and the frames that move them.
 */
import { liquidityUsdOf, matchesAppHomeLaneFilter, type AppHomeFilters } from "@blast/core/modules/social/contracts/app-home-filters.ts";
import { ADDED_BASE, coinTypeOf, HOT_VOLUME, KIND_OF_LANE, LANE_ROWS, LANES, launchIdOf, POOL_COIN, poolOf, SEEDS, seedCoin, type BoardCoin, type Lane, type PresaleOf } from "./board.ts";

export const WINDOWS = ["5m", "1h", "6h", "24h"] as const;
export type HomeWindowName = (typeof WINDOWS)[number];
export type Stats = { cap: number; holders: number; progress: number; vol: number; change: number };

const HUES = [[95, 140], [280, 320], [200, 250], [20, 50], [330, 10], [160, 200], [45, 80], [250, 290]] as const;
function icon(symbol: string, i: number): string {
  const [a, b] = HUES[(symbol.charCodeAt(0) + i) % HUES.length]!;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${a} 70% 62%)"/><stop offset="1" stop-color="hsl(${b} 72% 38%)"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><text x="32" y="42" font-family="Arial" font-weight="700" font-size="28" fill="#fff" text-anchor="middle">${symbol[0]}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function sparkOf(cap: number, changePct: number, seed: number, now: number): [number, string][] {
  const pts: [number, string][] = [];
  let s = seed * 7919 + 13, y = 0;
  const raw: number[] = [];
  for (let k = 0; k < 48; k++) { s = (s * 16807) % 2147483647; y += s / 2147483647 - 0.5; raw.push(y); }
  const end = cap / 1e9, start = end / (1 + changePct / 100), a = raw[0]!, b = raw[47]!;
  for (let k = 0; k < 48; k++) {
    const base = start + (end - start) * k / 47;
    const wobble = (raw[k]! - a - (b - a) * k / 47) * end * 0.012;
    pts.push([now - (47 - k) * 1_800_000, Math.max(end * 0.2, base + wobble).toFixed(12)]);
  }
  return pts;
}

const linksOf = (sym: string, code: string) => ({
  x: code.includes("x") ? `https://x.com/${sym.toLowerCase()}` : null,
  telegram: code.includes("t") ? `https://t.me/${sym.toLowerCase()}` : null,
  website: code.includes("w") ? `https://${sym.toLowerCase()}.example` : null,
});
const AMOUNT = { quote_type: "0x2::sui::SUI", quote_symbol: "SUI", quote_decimals: 9, atoms: "0", usd: "0.00", usd_complete: true };
const usdAmount = (usd: number) => ({ ...AMOUNT, usd: usd.toFixed(2) });

/**
 * What the window was bought and sold for, and by how many wallets.
 *
 * A lane each way, so the pressure bar can be read in all three of its states on one board: the new
 * lane leans hard into buying, the graduating lane is nearly even, and a graduated coin sells more
 * than it buys.
 *
 * The unpriced states -- a window with no priced trade at all, and one with some -- have no coin
 * here, because no seed coin is ever handed them. They are covered where their arithmetic lives, in
 * `coin-page-facts.test.tsx`, rather than by a branch on a symbol this board does not contain.
 */
function sides(coin: BoardCoin, s: { vol: number }) {
  const share = { new: 0.82, graduating: 0.52, graduated: 0.38 }[coin.lane];
  return {
    buyers: Math.max(1, Math.round(12 * share)),
    sellers: Math.max(1, Math.round(12 * (1 - share))),
    bought: [usdAmount(s.vol * share)],
    sold: [usdAmount(s.vol * (1 - share))],
  };
}

/** The board: every coin's stats, and each lane's membership in order (coins a spec added come first). */
/** A seed coin's first-frame stats; numbered extras sit lower in their lane. */
function seedStats(coin: BoardCoin, i: number): Stats {
  const [, , cap0, chg, prog] = coin.seed;
  const extraProgress = coin.lane === "new" ? 900 : 5_900 - (i - SEEDS[coin.lane].length) * 100;
  return {
    cap: coin.extra ? Math.round(cap0 * 0.7) : cap0,
    holders: 40 + (coin.n * 7) % 900,
    progress: coin.lane === "graduated" ? 10_000 : coin.extra ? extraProgress : prog * 100,
    vol: coin.extra ? 100 : coin.seed[8],
    change: Math.round(chg * 100),
  };
}

/** A trade the stub sent, as the indexer's own list has it a moment later. */
export type SentTrade = Readonly<{ id: string; n: number; side: "buy" | "sell"; sui: number; usd: number; actor: string; atMs: number }>;
export type QuietCoin = Readonly<{ side: "buy" | "sell"; usd: string; agoMs: number; moneyUsd?: string }>;

/** What a read says of a coin nobody traded for a day. */
function quietFields(quiet: QuietCoin | undefined, window: string, now: number, pool: string | null) {
  if (!quiet) return {};
  const at_ms = now - quiet.agoMs;
  return {
    volume_usd: "0.00", hot: false, last_trade_ms: at_ms, last_trade: { side: quiet.side, usd: quiet.usd, at_ms },
    activity: { scope: "pool", window, from_ms: now - 86_400_000, to_ms: now, participants: 0, events: 0, buyers: 0, sellers: 0, bought: [], sold: [], backers: 0, claimers: 0, committed: [], latest_ms: null, preview: [] },
    ...(pool && { dex_swaps: { scope: "cetus_bluefin", count: 0, to_ms: now, market_checkpoint: 100 } }),
    ...(quiet.moneyUsd && (pool ? { pool_liquidity: { chain: "sui", pool_key: pool, usd: quiet.moneyUsd, reserves_as_of_ms: now - 5_000 } } : { curve_liquidity: { usd: quiet.moneyUsd } })),
  };
}

export class Board {
  freeze = true;
  readonly stats = new Map<number, Stats>();
  readonly coins = new Map<number, BoardCoin>();
  readonly lanes: Record<Lane, number[]> = { new: [], graduating: [], graduated: [] };
  readonly born = new Map<number, number>();
  /** When a coin graduated during the test; a seeded one did ten minutes after its launch. */
  readonly graduatedAt = new Map<number, number>();
  /** Coins whose holder snapshot went away (a `holders_unavailable` tick): their reads carry no count either. */
  readonly holdersUnavailable = new Set<number>();
  /** Coins someone paid to boost, earliest payer first, and when each boost ends. */
  readonly boosts = new Map<number, number>();
  /** Coins nobody traded for a day: their last trade, and the money left behind them. */
  readonly quiet = new Map<number, QuietCoin>();
  /** Every trade sent since the reset, newest first. */
  readonly trades: SentTrade[] = [];
  #added = 0;

  constructor() { this.reset(); }

  reset(): void {
    this.stats.clear(); this.coins.clear(); this.born.clear(); this.graduatedAt.clear(); this.holdersUnavailable.clear(); this.boosts.clear(); this.quiet.clear(); this.trades.length = 0; this.#added = 0;
    const now = Date.now();
    for (const lane of LANES) {
      this.lanes[lane] = [];
      for (let i = 0; i < LANE_ROWS; i++) {
        const coin = seedCoin(lane, i);
        const ageH = coin.seed[5];
        this.coins.set(coin.n, coin);
        this.lanes[lane].push(coin.n);
        this.born.set(coin.n, now - Math.round(ageH * 3_600_000) - (coin.extra ? i * 3_600_000 : 0));
        this.stats.set(coin.n, seedStats(coin, i));
      }
    }
  }

  bySymbol(symbol: string): BoardCoin {
    for (const coin of this.coins.values()) if (coin.symbol === symbol.toUpperCase()) return coin;
    throw new Error(`no coin ${symbol} on the stub board`);
  }

  /** Arrival tests need a new curve ahead of the seeded rows, whose highest fill is 32%. */
  add(lane: Lane, symbol: string, name: string, cap = 5_000, presale: PresaleOf | null = null): BoardCoin {
    const n = ADDED_BASE + this.#added++;
    const seed = [symbol, name, cap, 0, lane === "graduated" ? 100 : lane === "graduating" ? 60 : 48, 0, "x", false, 50] as const;
    const coin: BoardCoin = { n, symbol, name, lane, kind: KIND_OF_LANE[lane], coinType: coinTypeOf(n, symbol), seed, extra: false, presale };
    this.coins.set(n, coin);
    this.born.set(n, Date.now());
    this.stats.set(n, { cap, holders: 1, progress: lane === "graduated" ? 10_000 : seed[4] * 100, vol: 50, change: 0 });
    this.lanes[lane].unshift(n);
    if (this.lanes[lane].length > LANE_ROWS) this.lanes[lane].pop();
    return coin;
  }

  /** A bonding coin's curve fills: it leaves Bonding for the top of Graduated. */
  graduate(symbol: string): BoardCoin {
    const { n, ...coin } = this.bySymbol(symbol);
    const graduated: BoardCoin = { ...coin, n, lane: "graduated", kind: KIND_OF_LANE.graduated };
    this.lanes[coin.lane] = this.lanes[coin.lane].filter((other) => other !== n);
    this.lanes.graduated = [n, ...this.lanes.graduated].slice(0, LANE_ROWS);
    this.coins.set(n, graduated);
    this.stats.get(n)!.progress = 10_000;
    this.graduatedAt.set(n, Date.now());
    return graduated;
  }

  row(n: number, window: string, liveMetrics = false, dexSides = false) {
    const now = Date.now();
    const coin = this.coins.get(n)!;
    const s = this.stats.get(n)!;
    const graduated = coin.lane === "graduated";
    const born = this.born.get(n)!;
    const index = this.lanes[coin.lane].indexOf(n);
    // A presale coin with a pool has no curve and no launch (the contract's "any other coin").
    const { presale } = coin;
    return {
      presale_id: presale?.presaleId ?? null, coin_type: coin.coinType, symbol: coin.symbol, name: coin.name, icon_url: this.freeze ? null : icon(coin.symbol, index),
      ...(coin.seed[7] ? { verified_team: true } : {}),
      decimals: 9, lifecycle: graduated ? "migrated" : "live", venue: presale?.venue ?? (graduated ? "cetus" : "blast_curve"), tradable: true,
      opened_ms: born, launched_ms: born, launch_id: presale ? null : launchIdOf(n),
      curve: presale ? null : { lifecycle: graduated ? "migrated" : "live", progress_bps: s.progress, quote_remaining: null },
      graduated_ms: graduated && !presale ? this.graduatedAt.get(n) ?? born + 600_000 : null,
      quote: { type: "0x2::sui::SUI", symbol: "SUI", decimals: 9 },
      price_usd: (this.freeze ? Number((s.cap / 1e9).toPrecision(2)) : s.cap / 1e9).toFixed(12), price_as_of_ms: now - 5_000, change_24h_bps: s.change,
      live_inputs: { total_supply: "1000000000000000000", circulating_supply: "1000000000000000000", open_1h_usd: null, open_24h_usd: null, baselines_until_ms: now + 60_000 },
      spark: graduated ? sparkOf(s.cap, s.change / 100, n, now) : [], fdv_usd: `${s.cap}.00`,
      ...this.#holderFields(n, liveMetrics, now),
      activity: { scope: "pool", window, from_ms: now - 3_600_000, to_ms: now, participants: 3, events: 9, ...sides(coin, s), backers: 0, claimers: 0, committed: [], latest_ms: now - 10_000, preview: [] },
      ...(dexSides && coin.symbol === POOL_COIN && { dex_swaps: {
        scope: "cetus_bluefin", count: 28, to_ms: now, market_checkpoint: 100, sides: { buys: 21, sells: 7 },
      } }),
      sale: null, top_holders: { holders: [], share_bps: null },
      discussion: { posts: 0 }, rank: { score: 100 - Math.max(0, index), why: "volume" },
      market_cap_usd: `${s.cap}.00`, volume_usd: `${s.vol}.00`, last_trade_ms: now - 10_000, progress_bps: s.progress, known_deployer: coin.seed[7],
      hot: s.vol >= HOT_VOLUME,
      links: linksOf(coin.symbol, coin.seed[6]), pool_key: poolOf(coin),
      ...(liveMetrics && coin.symbol === POOL_COIN && { pool_liquidity: {
        chain: "sui" as const, pool_key: poolOf(coin), usd: "90000.00", reserves_as_of_ms: now - 5_000,
      } }),
      ...quietFields(this.quiet.get(n), window, now, graduated ? poolOf(coin) : null),
    };
  }

  /** The read's holder count and, with live metrics, its 5-minute baseline; none while the coin's snapshot is gone. */
  #holderFields(n: number, liveMetrics: boolean, now: number) {
    // As the backend reads a coin with no holder snapshot: a null observation, no count, no baseline.
    if (this.holdersUnavailable.has(n)) return { holders: null, holders_as_of_ms: null, holder_observation: { holders: null, market_checkpoint: 100, as_of_ms: now - 1_000 } };
    const { holders } = this.stats.get(n)!;
    return {
      holders, holders_as_of_ms: now - 5_000,
      ...(liveMetrics && { holder_baseline_5m: { holders, holders_at_start: 40, market_checkpoint: 100, as_of_ms: now - 1_000, valid_until_ms: now + 60_000 } }),
    };
  }

  read(window: string, liveMetrics = false, filters: AppHomeFilters = {}, dexSides = false) {
    const clock = Date.now();
    const columns = Object.fromEntries(LANES.map((lane) => [lane, this.lanes[lane]
      .map((n) => this.row(n, window, liveMetrics, dexSides))
      .filter((coin) => matchesAppHomeLaneFilter(filters[lane], {
        marketCapUsd: Number(coin.market_cap_usd), holders: coin.holders, volumeUsd: Number(coin.volume_usd), liquidityUsd: liquidityUsdOf(coin),
        verified: coin.known_deployer, launchedMs: coin.launched_ms, progressBps: coin.progress_bps, lastTradeMs: coin.last_trade_ms,
      }, clock))]));
    const promoted = [...this.boosts].map(([n, end]) => ({ ...this.row(n, window, liveMetrics, dexSides), promoted_until_ms: end }));
    return { window, clock_ms: clock, as_of: { checkpoint: 100, timestamp_ms: clock - 1_000, lag_ms: 1_000 }, columns, ...(promoted.length > 0 && { promoted }) };
  }

  /** The coin_stats frame for one coin, after its stats moved. */
  statsFrame(n: number, provenance: { checkpoint: number; timestamp_ms: number }) {
    const { checkpoint, timestamp_ms } = provenance;
    const s = this.stats.get(n)!;
    const coin = this.coins.get(n)!;
    return {
      type: "coin_stats", coin: coin.coinType, pool_key: poolOf(coin), checkpoint, timestamp_ms, cursor: `${checkpoint}:0:${n}:0`, provenance,
      market: { market_cap_usd: `${s.cap}.00`, change_24h_bps: String(s.change) }, holders: s.holders, progress_bps: s.progress,
      volume_24h: { usd: `${s.vol}.00`, usd_complete: true },
      windows: Object.fromEntries(WINDOWS.map((w) => [w, { volume_usd: `${s.vol}.00`, change_bps: String(s.change) }])),
    };
  }
}

