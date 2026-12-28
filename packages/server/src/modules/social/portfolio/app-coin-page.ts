import { addExact, exactDecimal, ZERO_EXACT } from "@blast/core/lib/exact-amount.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import type { ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import {
  PORTFOLIO_COIN_EXTRAS, PORTFOLIO_COINS_DAY_POINTS, PORTFOLIO_COINS_WITH_PARAM, type AppPortfolioCoinPage, type PortfolioCoinExtra,
} from "@blast/core/modules/social/contracts/app-portfolio.ts";
import { TEST_SUI_COIN_TYPES } from "@blast/core/modules/social/contracts/create.ts";
import type { SocialPriceHistory } from "@blast/core/modules/social/contracts/prices.ts";
import { PORTFOLIO_COIN_TYPES } from "@blast/core/modules/social/portfolio/read.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";

import { createSemaphore } from "../../../lib/concurrency.ts";
import { dayOpenAt, PORTFOLIO_PRICE_FIGURES_SQL } from "../prices/history.ts";
import { readPrices } from "../prices/route.ts";
import { readSteps } from "../read-steps.ts";
import { readCoinPageWith, type HeldCoin } from "./coin-page.ts";
import { moveBetween, valueAtCutoff, type PriceRow } from "./summary.ts";

const DAY_MS = 86_400_000;
/** The coins are there already. Nobody waits longer for what goes beside them. */
const BESIDE_MS = 700;
/** Prices of a day ago are the same for everybody, so whoever holds a coin shares them for this long. */
const SHARED_MS = 15_000;
const SHARED_COINS = 5_000;
/** Reads of them that a process runs at a time. A slow replica never lends more connections to this. */
const AT_ONCE = 3;

/** What the app asks for beside the page, or null when it asks for nothing. */
export function coinExtras(params: URLSearchParams): ReadonlySet<PortfolioCoinExtra> | null {
  const asked = params.getAll(PORTFOLIO_COINS_WITH_PARAM);
  if (asked.length === 0) return null;
  const names = asked[0]!.split(",");
  const known = names.filter((name): name is PortfolioCoinExtra => (PORTFOLIO_COIN_EXTRAS as readonly string[]).includes(name));
  if (asked.length !== 1 || known.length !== names.length) throw new SocialRouteError("invalid_parameter", { extra: { parameter: PORTFOLIO_COINS_WITH_PARAM } });
  return new Set(known);
}

type Day = Pick<SocialPriceHistory, "change_24h_bps" | "points">;
const NO_DAY: Day = { change_24h_bps: null, points: [] };

/**
 * One value for each coin, shared for a short time by everybody who holds it. Time goes in steps, so all coins of an
 * answer are read for the same moment. A coin somebody is asking for already is waited for, not asked for again.
 */
function sharedByCoin<Value>(none: Value) {
  let step = { atMs: 0, kept: new Map<string, Promise<Value>>() };
  return async function valuesOf(coins: readonly string[], nowMs: number, load: (missing: readonly string[], atMs: number) => Promise<ReadonlyMap<string, Value>>): Promise<ReadonlyMap<string, Value>> {
    const startMs = nowMs - nowMs % SHARED_MS;
    if (startMs > step.atMs) step = { atMs: startMs, kept: new Map() };
    const { atMs, kept } = step;
    const missing = [...new Set(coins)].filter((coin) => !kept.has(coin));
    if (missing.length > 0) {
      const loading = load(missing, atMs);
      for (const coin of missing) kept.set(coin, loading.then((loaded) => loaded.get(coin) ?? none));
      // What failed is asked for again by the next one who needs it.
      loading.catch(() => { for (const coin of missing) kept.delete(coin); });
    }
    const values = Promise.all(coins.map(async (coin) => [coin, await kept.get(coin)!] as const));
    for (const coin of kept.keys()) if (kept.size > SHARED_COINS) kept.delete(coin); else break;
    return new Map(await values);
  };
}

/** The coins at their prices now and 24 hours ago, by the rules of the summary's move: one without an earlier price counts as unchanged, one without a price now isn't counted. */
function moveOf(held: readonly HeldCoin[], before: ReadonlyMap<string, PriceRow | null>): AppPortfolioCoinPage["move_24h"] {
  let [opening, current] = [ZERO_EXACT, ZERO_EXACT];
  for (const coin of held) {
    const value = exactDecimal(coin.value_usd_exact);
    if (value === null) continue;
    current = addExact(current, value);
    opening = addExact(opening, valueAtCutoff(coin.balance, coin.decimals, before.get(coin.coin_type) ?? undefined) ?? value);
  }
  return moveBetween(opening, current);
}

/** USDC stands still, and so does test SUI, which is worth nothing. */
const STILL: ReadonlySet<string> = new Set([PORTFOLIO_COIN_TYPES.usdc, ...TEST_SUI_COIN_TYPES]);

type Input = Readonly<{
  db: ReadableDatabase;
  addresses: readonly string[];
  page: number;
  search: string;
  nowMs: number;
  hideSmall: boolean;
  extras: ReadonlySet<PortfolioCoinExtra>;
}>;

/** One page of coins with what the iPhone app shows beside it (`contracts/app-portfolio.ts`). `prices` is only opened for what goes beside. */
export function createAppCoinPage(prices: (startBefore: AbortSignal) => ReadableDatabase) {
  const slots = createSemaphore(AT_ONCE);
  const [figures, days] = [sharedByCoin<PriceRow | null>(null), sharedByCoin<Day>(NO_DAY)];

  /**
   * The replica for one load of prices, in its turn. Others may wait for the same load, so its time is its own and not
   * that of the request that began it. What hasn't begun by then never does.
   */
  function pricesInTime(): ReadableDatabase {
    const over = AbortSignal.timeout(BESIDE_MS);
    return {
      async read(...query) {
        const release = await slots.acquire(BESIDE_MS);
        try {
          over.throwIfAborted();
          return await prices(over).read(...query);
        } finally {
          release();
        }
      },
    };
  }

  async function readMove(held: readonly HeldCoin[], nowMs: number): Promise<AppPortfolioCoinPage["move_24h"]> {
    // Without a price for SUI most of the money is missing, and the rest would pass for all of it.
    if (held.some((coin) => coin.coin_type === PORTFOLIO_COIN_TYPES.sui && !(Number(coin.value_usd_exact) > 0))) return null;
    const asked = held.filter((coin) => coin.value_usd_exact !== null && !STILL.has(coin.coin_type)).map((coin) => coin.coin_type);
    return moveOf(held, await figures(asked, nowMs, async (missing, atMs) => {
      const { rows } = await pricesInTime().read<PriceRow>(PORTFOLIO_PRICE_FIGURES_SQL, [missing, atMs - DAY_MS, dayOpenAt(atMs)]);
      return new Map(rows.map((row) => [missing[row.ord - 1]!, row]));
    }));
  }
  const readDays = (coins: readonly string[], nowMs: number) => days(coins, nowMs, async (missing, atMs) => {
    const answer = await readPrices(pricesInTime(), { presales: [], coins: missing, window: "24h", points: PORTFOLIO_COINS_DAY_POINTS }, atMs);
    return new Map(answer.prices.map(({ coin_type: coin, change_24h_bps, points }) => [coin, { change_24h_bps, points }]));
  });

  return async function readAppCoinPage({ db, addresses, page, search, nowMs, hideSmall, extras }: Input): Promise<AppPortfolioCoinPage> {
    const step = readSteps("portfolio_coins");
    const read = await step("coins", () => readCoinPageWith(db, addresses, page, search, nowMs, hideSmall, { sync: extras.has("sync") || extras.has("move"), held: extras.has("move") }));
    const { coins } = read.page;
    const unavailable: ("move" | "days")[] = [];
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Too late to show beside the coins.")), BESIDE_MS); });
    late.catch(() => undefined);
    async function inTime<Value>(part: "move" | "days", load: () => Promise<Value>): Promise<Value | null> {
      try {
        return await Promise.race([step(part, load), late]);
      } catch {
        recordMetric("social.portfolio", { part: `coins_${part}`, outcome: "unavailable" });
        unavailable.push(part);
        return null;
      }
    }
    const [move, day] = await Promise.all([
      // Coins of a wallet that is still being read are missing, and their value would look like a gain when they come.
      read.held && read.sync?.status === "ready" ? inTime("move", () => readMove(read.held!, nowMs)) : null,
      extras.has("days") && coins.length > 0 ? inTime("days", () => readDays(coins.map((coin) => coin.coin_type), nowMs)) : null,
    ]);
    clearTimeout(timer);
    return {
      ...read.page,
      coins: extras.has("days") ? coins.map((coin) => ({ ...coin, ...(day?.get(coin.coin_type) ?? { change_24h_bps: null, points: null }) })) : coins,
      ...(read.sync && extras.has("sync") ? { wallet_sync: read.sync } : {}),
      ...(extras.has("move") ? { move_24h: move } : {}),
      unavailable: unavailable.sort(),
    };
  };
}
