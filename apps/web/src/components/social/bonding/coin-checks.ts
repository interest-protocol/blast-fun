import type { HomeCoin } from "@blast/core/web/contracts/home.ts";
import { quietForDay } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_WINDOW_MS } from "@blast/core/modules/social/contracts/home.ts";
import { MIGRATOR_VENUES } from "@blast/core/modules/launchpad-contract/venues.ts";
import { FEW_HOLDERS } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import type { CoinStat } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import type { HolderRead } from "#web/components/launchpad/coin/frame-evidence.ts";
import type { LiveCoin, LiveCoinStats } from "#web/components/launchpad/coin/live-coin.ts";
import { coinStatsOf, top25Stat, traderHealthOf, type TraderHealth } from "#web/components/social/app-home/trader-stats.ts";
import { readableUsd } from "#web/lib/market-format.ts";

import { THIN_POOL_USD, type CheckStats } from "./coin-risk.ts";

/**
 * The shares the coin's live frame answers, as `TraderHealth` keys, and only the ones it answered.
 *
 * The frame's `health` block is laid over the polled read's figures rather than passed to
 * `traderHealthOf` as a lane stat, because that function takes Home's `LiveStat` and a coin page's
 * frame is not one. Only the answered fields are laid over: the relay sends `null` for a figure it
 * does not have, and `null` is not zero -- it must never overwrite a share the read did answer. The frames of a coin
 * whose launcher is no longer its Dev carry no Dev: the read's stands, or a trade would blank it until the next read.
 *
 * Where both have a share the frame wins, because the frame is already the newer of the two
 * wherever it is non-null (`statsAfterRead` drops a frame older than the read before this sees it).
 *
 * `curveBps` is not here. Every share in the block is measured against a live supply the bonding
 * curve is part of, so on a coin still filling, the curve's own share sits in every denominator and
 * the ten largest wallets read low whatever they hold. That is a caveat the Checks panel should
 * carry and does not yet; it is decoded and unused rather than undecoded and unknown.
 */
export function frameHealth(stats: LiveCoinStats | null, read: TraderHealth = {}): TraderHealth {
  const health = stats?.health;
  if (!health) return read;
  const fallback = { ...read };
  if (health.top10Bps !== null) {
    delete fallback.top10Missing;
    delete fallback.top10OutsideCoverage;
  }
  if (health.devBps !== null || health.devSold !== null) delete fallback.noDev;
  return {
    ...fallback,
    ...(health.devSold !== null && { devSold: health.devSold }),
    ...(health.devBps !== null && { devBps: health.devBps }),
    ...(health.top10Bps !== null && { top10Bps: health.top10Bps }),
    ...(health.top25Bps !== null && { top25Bps: health.top25Bps }),
    ...(health.sniperBps !== null && { sniperBps: health.sniperBps }),
    ...(health.insiderBps !== null && { insiderBps: health.insiderBps }),
    ...(health.bundledBps !== null && { bundledBps: health.bundledBps }),
  };
}

/**
 * The shares no read answers, from the coin's newest frame whatever its age. `statsAfterRead` withholds
 * a frame once a read catches up with it, which is right for a share the read also has; these would
 * vanish with nothing to take their place, and could lower the risk level with them. A trade or a
 * holder change sends the next frame, so the last one stands until then.
 */
function frameOnlyShares(latest: LiveCoinStats | null): TraderHealth {
  const { sniperBps = null, insiderBps = null, bundledBps = null } = latest?.health ?? {};
  return {
    ...(sniperBps !== null && { sniperBps }),
    ...(insiderBps !== null && { insiderBps }),
    ...(bundledBps !== null && { bundledBps }),
  };
}

/**
 * What the Checks card is drawn from, whichever coin page holds it: Home's row for the coin (its
 * `trader_stats` and `top_holders`), the coin's live frame once it is newer than that row
 * (`statsAfterRead`), its newest frame whatever its age (`frameOnlyShares`), and the pool's liquidity in dollars. A bonding coin and a graduated sale read
 * these differently, so each page builds its own source; the card is the same.
 */
export type CheckSource = Readonly<{
  curve?: CheckStats["curve"];
  coin: HomeCoin;
  /**
   * The wallet that called launch, and its account's callsign once known. Largest holder leaves the
   * dev out (Jose, 2026-12-19): the dev has its own row, so the same wallet never counts twice.
   */
  dev?: CheckDev;
  /**
   * The coin read came without trader stats and the page is still asking again (`statsRetrying`).
   * Only then does a missing Top 10 or Dev hold the level back; once the re-reads are spent the
   * card stands on the checks it has, as it does for any check that did not load.
   */
  statsRetry?: boolean;
  streamed: LiveCoinStats | null;
  latest: LiveCoinStats | null;
  devHealth?: LiveCoin["devHealth"];
  /** The holder count the page shows, when it has a read of its own: the warning is about that count, never another. */
  holders?: number | null;
  liquidityUsd: string | null;
}>;

/** `callsign` is undefined while the dev's profile read is on its way, and null when it has none. */
export type CheckDev = Readonly<{ address: string | null; callsign?: string | null }>;

/** Whether a holder row is the dev: its wallet, or the account that wallet belongs to. */
export function isDev(holder: HomeCoin["top_holders"]["holders"][number], dev: CheckDev | undefined): boolean {
  if (!dev) return false;
  const { actor } = holder;
  if (actor.type === "address") return dev.address !== null && actor.address === dev.address;
  return dev.callsign != null && actor.callsign === dev.callsign;
}

/**
 * A holder's share as the Checks card writes it: one decimal, floored, so Largest holder and Dev
 * state the figure that set their band ("11.0%", not "11%" for a holder past the 10% line). Top 10
 * keeps Home's figure, which the facts row beside it shows too. Under 0.1% reads "<0.1%".
 */
export function checkShareText(bps: number): string {
  if (bps === 0) return "0%";
  if (bps < 10) return "<0.1%";
  return `${(Math.floor(bps / 10) / 10).toFixed(1)}%`;
}

/**
 * Ours: the least the dev must have bought for "sold N% of buy" to be said. blast-infra floors both
 * totals to whole basis points of the supply, so each is up to 1 bps low; at 50 bps bought that moves
 * the percent by at most about 2 points, and below it a 1.9/1.0 split arrives as 1/1 and reads 100%.
 * A smaller buy keeps the plain "sold" / "hasn't sold".
 */
const DEV_BOUGHT_MIN_BPS = 50n;

/**
 * A quiet pool may have only the snapshot. Its outer checkpoint says when the totals were read,
 * the inner one when they last changed. A full frame at the same or a newer checkpoint takes over.
 * Keep both totals together and only beside the same holding and sale flag as the card.
 */
function devTradesOf(latest: LiveCoinStats | null, snapshot: LiveCoin["devHealth"], displayed: TraderHealth): TraderHealth {
  const current = snapshot && (!latest || snapshot.asOf > latest.checkpoint);
  if (current && displayed.devSold !== snapshot.dev_sold) return {};
  const health = current
    ? { devBps: Number(snapshot.dev_bps), devSold: snapshot.dev_sold, devBoughtBps: snapshot.dev_bought_bps, devSoldBps: snapshot.dev_sold_meme_bps }
    : latest?.health;
  if (!health || health.devBoughtBps === null || health.devSoldBps === null) return {};
  if (health.devBps === null || health.devBps !== displayed.devBps) return {};
  if (health.devSold != null && displayed.devSold != null && health.devSold !== displayed.devSold) return {};
  // A floored zero can include a buy under one basis point. Only the sale flag is exact.
  return { devBoughtBps: health.devBoughtBps, devSoldBps: health.devSoldBps };
}

/**
 * How much of what the dev bought it has sold, in whole percent as the row writes it: at least 1
 * when it sold any, 100 only when it sold all it bought (or more: coins it got another way), so the
 * figure never says none or all when it is not. Null when the buy is unmeasurable.
 */
export function devSoldPercent(boughtBps: string, soldBps: string): NonNullable<CoinStat["sellPercent"]> | null {
  const bought = BigInt(boughtBps);
  const sold = BigInt(soldBps);
  if (bought === 0n) return null;
  if (sold === 0n) return 0;
  if (sold >= bought) return 100;
  const whole = (sold * 100n) / bought;
  // A sale just above half is High. Keep that distinction even below floating-point precision.
  if (whole === 50n && sold * 2n > bought) return ">50";
  return Math.max(1, Number(whole));
}

/** What the dev did with its buy, as the row's second part. */
function devSelling(health: TraderHealth): Readonly<{ text: string; say: string; percent?: NonNullable<CoinStat["sellPercent"]>; sold: boolean }> | null {
  const percent = health.devBoughtBps != null && health.devSoldBps != null && BigInt(health.devBoughtBps) >= DEV_BOUGHT_MIN_BPS
    ? devSoldPercent(health.devBoughtBps, health.devSoldBps) : undefined;
  if (percent) {
    const spoken = percent === ">50" ? "more than 50" : percent;
    return { text: `sold ${percent}% of buy`, say: ` and has sold ${spoken}% of what it bought`, percent, sold: true };
  }
  // `devSold` is exact and only ever turns true; the totals are floored. A dev that sold too little to
  // reach 1 bps reads "sold", never "hasn't sold" or "didn't buy".
  if (health.devSold === true) return { text: "sold", say: " and has sold", sold: true };
  if (percent === 0) return { text: "hasn\u2019t sold", say: " and has never sold", percent, sold: false };
  if (health.devSold == null) return null;
  return { text: "hasn\u2019t sold", say: " and has never sold", sold: false };
}

/**
 * The dev's row: what the dev holds first, then what it did with its buy ("Holds 34.8% · sold 56%
 * of buy", "Holds 0% · sold 100% of buy", "Holds 5.1% · hasn't sold"),
 * Jose's format of 2026-12-19. The selling part has its own band (`sellPercent`); the row's level is
 * the worse of the two. Before either source gives what the dev bought, it reads "sold" with no
 * band, never a guess. No launcher, no row: a sale's coin or an ecosystem coin says nothing here.
 */
export function devCheck(health: TraderHealth, who: "dev" | "launcher" = "dev"): CoinStat | undefined {
  if (health.noDev) return undefined;
  const selling = devSelling(health);
  // A sale with no share to place (the supply is unknown) is still a fact; it has no band to set.
  if (health.devBps == null) return selling?.sold ? { text: "Has sold", value: 0, sold: true, unbanded: true, say: `The ${who} has sold` } : undefined;
  const held = checkShareText(health.devBps);
  return {
    text: selling ? `Holds ${held} \u00b7 ${selling.text}` : `Holds ${held}`,
    value: health.devBps,
    ...(selling?.sold && { sold: true as const }),
    ...(selling?.percent !== undefined && { sellPercent: selling.percent }),
    say: `The ${who} holds ${held}${selling?.say ?? ""}`,
  };
}

/** The launcher's own row, written as the dev's: only once another wallet is the dev, so one wallet never has two rows. */
function launcherCheck(read: NonNullable<HomeCoin["trader_stats"]>["launcher"]): CoinStat | undefined {
  if (!read) return undefined;
  return devCheck({ devBps: read.bps, devSold: read.sold, devBoughtBps: read.bought_bps?.toString(), devSoldBps: read.sold_bps?.toString() }, "launcher");
}

/**
 * The largest holder's share, from the row's `top_holders` (ranked by balance, so the first is the
 * largest). A holder is a wallet, or an account that shares its wallets with all of them summed,
 * which is why the row says holder and not wallet.
 * No holder rows is no holder data: the row says so and is never drawn as 0%.
 *
 * `excludesServices` is the read's `top10_excludes_services`: Largest follows Top 10's rule, so the
 * two never disagree. With it, a wallet blast-infra lists as a service (a burn address, Blast's own,
 * a router) is skipped, and the figure says so (`excludesServices`, its label through `checkLabel`).
 * Without it, tagged holders still count, as they do in Top 10.
 */
export function largestStat(holders: HomeCoin["top_holders"], excludesServices = false, dev?: CheckDev): CoinStat {
  const ranked = holders.holders.filter((holder) => !(excludesServices && holder.service) && !isDev(holder, dev));
  const share = ranked[0]?.share_bps;
  if (share == null) return { text: "", value: 0, none: true, say: noLargest(holders.holders.length, ranked.length, dev !== undefined) };
  const rule = excludesServices ? { excludesServices: true as const } : {};
  const who = `${excludesServices ? "The largest holder outside service wallets" : "The largest holder"}${dev ? " other than the dev" : ""}`;
  if (share === 0) return { text: "0%", value: 0, zero: true, say: `${who} owns less than 0.01%`, ...rule };
  const text = largestShareText(share);
  return { text, value: share, say: `${who} owns ${text}`, ...rule };
}

/** Just past the 10% line, one decimal would read "10.0%" on a High: two decimals show the crossing. */
export function largestShareText(bps: number): string {
  return bps > 1_000 && bps < 1_010 ? `${(bps / 100).toFixed(2)}%` : checkShareText(bps);
}

/** Why Largest has no figure: no holder data, or only service wallets among the largest. */
function noLargest(listed: number, counted: number, withDev: boolean): string {
  if (listed === 0 || counted > 0) return "No holder data for this coin yet";
  return withDev ? "Only the dev and service wallets among the largest holders" : "Only service wallets among the largest holders";
}

/**
 * The dev's account is not known yet and an account leads the holders: it may be the dev's, so
 * Largest could still drop to the next holder. The level waits for the profile read, as it does
 * for Top 10 and Dev, rather than show High on the dev's own share and then turn Medium.
 */
function devAccountPending(holders: HomeCoin["top_holders"], dev: CheckDev | undefined): boolean {
  return dev !== undefined && dev.callsign === undefined && holders.holders.find((holder) => !holder.service)?.actor.type === "account";
}

/** A coin read's holder count. Without an indexed snapshot its date is the count's last change, so any later count already knows of it. */
export function holderReadOf(coin: Pick<HomeCoin, "holders" | "holders_as_of_ms" | "holder_observation" | "holder_baseline_5m">): HolderRead {
  const indexed = coin.holder_observation ?? coin.holder_baseline_5m;
  return indexed
    ? { holders: indexed.holders, checkpoint: indexed.market_checkpoint, atMs: indexed.as_of_ms }
    : { holders: coin.holders, atMs: coin.holders_as_of_ms };
}

export function countedAfter(read: HolderRead, other: HolderRead): boolean {
  if (read.checkpoint != null && other.checkpoint != null) return read.checkpoint > other.checkpoint;
  return (read.atMs ?? 0) > (other.atMs ?? 0);
}

/** The newest known count, so every place that shows or grades it agrees. A read that could not count hides none; the first wins a tie. */
export function newestHolders(...reads: readonly (HolderRead | null | undefined)[]): number | null {
  let newest: HolderRead | null = null;
  for (const read of reads) {
    if (read && read.holders !== null && (newest === null || countedAfter(read, newest))) newest = read;
  }
  return newest?.holders ?? null;
}

/**
 * The Holders warning: only when almost nobody holds the coin. An unknown count warns of nothing. On a
 * coin's first day the row has no band and says the coin is new: every launch starts with few holders (Jose, 2026-12-23).
 */
export function fewHoldersStat(holders: number | null | undefined, firstDay = false): CoinStat | undefined {
  if (holders == null || holders >= FEW_HOLDERS) return undefined;
  const text = holders === 0 ? "None" : `Only ${holders}`;
  const say = holders === 0 ? "Nobody holds this coin" : `${text} ${holders === 1 ? "wallet holds" : "wallets hold"} this coin`;
  if (firstDay) return { text: `${text} \u00b7 new coin`, value: holders, say: `${say}. The coin is new`, unbanded: true };
  return { text, value: holders, say };
}

const DAY_MS = 86_400_000;

/**
 * The coin is under a day old, by the newest clock and the earliest launch date the screen has of it. An unknown
 * date does not count as new. `liveAtMs` is when a live frame counted the holders.
 */
export function inFirstDay(reads: readonly Pick<HomeCoin, "launched_ms" | "opened_ms" | "activity">[], liveAtMs: number | null = null): boolean {
  const born = reads.flatMap((read) => read.launched_ms ?? read.opened_ms ?? []);
  return born.length > 0 && Math.min(...born) > Math.max(liveAtMs ?? 0, ...reads.map((read) => read.activity.to_ms)) - DAY_MS;
}

/** The venues whose every swap the read counts (`dex_swaps`), and the curve. A pool elsewhere may trade unseen. */
const COUNTED_VENUES: readonly string[] = ["blast_curve", ...MIGRATOR_VENUES];

export type TradedRead = Omit<Parameters<typeof quietForDay>[0], "last_trade_ms" | "past_line">
  & Pick<HomeCoin, "launched_ms" | "opened_ms"> & Readonly<{ last_trade_ms?: number | null }>;

/** The read proves a trade at or after this time; 0 when it saw none. `activity.latest_ms` also moves when a presale backer claims, so it proves none. */
function tradedSince({ activity, dex_swaps, last_trade_ms }: TradedRead): number {
  const window = HOME_WINDOW_MS[activity.window];
  return Math.max(
    last_trade_ms ?? 0,
    activity.buyers + activity.sellers > 0 ? activity.to_ms - window : 0,
    dex_swaps?.count ? dex_swaps.to_ms - window : 0,
  );
}

/**
 * When the read's day ended, if it counted that whole day and found no trade in a coin at least that old;
 * else 0. A coin with an unknown launch date may be younger, so it proves nothing.
 */
function quietDayEnd(read: TradedRead): number {
  const { activity, dex_swaps, venue } = read;
  const end = venue === "blast_curve" ? activity.to_ms : dex_swaps?.to_ms;
  const born = read.launched_ms ?? read.opened_ms;
  if (end === undefined || born === null || born > end - DAY_MS) return 0;
  if (!COUNTED_VENUES.includes(venue) || activity.buyers + activity.sellers > 0) return 0;
  // `past_line` knows the pools we chart; a swap in any other pool is a trade too, so only the count can say none.
  return quietForDay({ ...read, last_trade_ms: read.last_trade_ms ?? null, past_line: undefined }, end) ? end : 0;
}

/**
 * The 24h trades warning, from every read the screen has of one coin. The newest quiet day decides: a
 * trade counted by an older read may have left the day since, so only one inside that day clears it.
 * `liveSinceMs` is the live feed's own proof of a trade (`LiveFigures`).
 */
export function noTradesStat(reads: readonly TradedRead[], liveSinceMs = 0): CoinStat | undefined {
  const quietUntil = Math.max(...reads.map(quietDayEnd));
  if (quietUntil === 0 || Math.max(liveSinceMs, ...reads.map(tradedSince)) >= quietUntil - DAY_MS) return undefined;
  return { text: "None", value: 0, say: "No trades in the last 24 hours" };
}

/** The pool's liquidity in dollars. A pool drained to $0 is a figure too, and the worst one. */
export function poolStat(liquidityUsd: string | null | undefined): CoinStat | undefined {
  const usd = Number(liquidityUsd);
  if (liquidityUsd == null || !Number.isFinite(usd)) return undefined;
  // $4,999 is a warning and $5,000 is not, so it reads in full instead of rounding up to "$5K".
  const rounded = readableUsd(liquidityUsd);
  const text = usd < THIN_POOL_USD.medium && rounded === readableUsd(`${THIN_POOL_USD.medium}`) ? `$${Math.floor(usd).toLocaleString("en-US")}` : rounded;
  return { text, value: usd, say: "Pool liquidity" };
}

/** Top 10 or Dev has neither a figure nor a reason for none: the row came without its trader stats. */
function unread(health: TraderHealth): boolean {
  if (health.inSale) return false;
  const top10 = health.top10Bps != null || health.top10Missing || health.top10OutsideCoverage;
  const dev = health.devBps != null || health.devSold != null || health.noDev;
  return !top10 || !dev;
}

/**
 * The card's figures through Home's own builders, so a share reads the same here as on the board:
 * the row's trader stats with the frame laid over (`frameHealth`), the pool's liquidity, and the
 * largest holder. With no holder rows, Top 10 is unavailable rather than a measured 0%.
 */
export function checkStatsOf({ curve, coin, streamed, latest, devHealth, holders, liquidityUsd, dev, statsRetry }: CheckSource): CheckStats {
  const merged = frameHealth(streamed, { ...traderHealthOf(undefined, "24h", undefined, false, coin), ...frameOnlyShares(latest) });
  const launcher = coin.trader_stats?.launcher;
  // A frame's totals are the launcher's. With another wallet as the dev they are never the dev's.
  const trades = launcher ? { devBoughtBps: null, devSoldBps: null } : devTradesOf(latest, devHealth, merged);
  const read = { ...merged, ...trades };
  // A frame that measured a share has holder data even when the row's list came back empty.
  const unheld = coin.top_holders.holders.length === 0 && !read.top10OutsideCoverage && !((read.top10Bps ?? 0) > 0);
  const health = unheld ? { ...read, top10Bps: null, top10Missing: true as const } : read;
  // No `pro_traders`: that count rides on Home's lane row, not on a coin read, so Pros draws nothing.
  const stats = coinStatsOf({ pro_traders: undefined }, { window: "24h", health });
  return {
    ...stats,
    liq: poolStat(liquidityUsd),
    holders: fewHoldersStat(holders ?? newestHolders(latest?.holderRead, holderReadOf(coin)), inFirstDay([coin], latest?.holderRead?.atMs)),
    // The live frames count a trade before the next read does.
    trades: noTradesStat([coin], latest?.tradedSinceMs),
    ...(curve && { curve }),
    dev: devCheck(health),
    launcher: launcherCheck(launcher),
    largest: largestStat(coin.top_holders, coin.trader_stats?.top10_excludes_services === true, dev),
    top25: top25Stat(health),
    ...(((statsRetry && unread(health)) || devAccountPending(coin.top_holders, dev)) && { unread: true as const }),
  };
}
