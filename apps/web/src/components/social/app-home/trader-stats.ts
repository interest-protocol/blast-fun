/*
 * Trader stats and the creator line from the Home read and its live figures. The blocks draw
 * these (`CoinStats`, `CoinCreator`); every item is absent when there is nothing to show.
 */
import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import { rolledHomeLaneNet } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { coreCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { HOME_WINDOW_MS, type HomeTrendingWindow } from "@blast/core/modules/social/contracts/home.ts";
import { shortAddress, shortQty } from "@blast/core/lib/format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { shareText, type CoinCreator, type CoinStat, type CoinStats } from "#web/components/blast-ui/blocks/home/coin-stats.ts";
import { holdersText as countText } from "#web/components/blast-ui/blocks/home/holder-count-text.ts";

import { SPOKEN_WINDOW } from "../coin-home/home-model.ts";
import { TRADER_STATS_HOLD_MS, type HeldTraderStats } from "../coin-home/market-refresh.ts";

import type { LiveStat, LiveWindow } from "./app-home-live.ts";

/**
 * Holder health and money flow for one coin. All optional: null or absent means unknown, which
 * shows nothing. Shares are basis points of live supply, dollars are plain numbers.
 *
 * Live supply, not the supply in wallets: the coins a curve has yet to sell are in the denominator though the
 * curve is never a holder. The coins it can never sell are not, so a wallet's share stays the same as a coin graduates.
 */
export type TraderHealth = Readonly<{
  devBps?: number | null;
  devSold?: boolean | null;
  /** What the launcher's own wallet bought and sold of the coin (`LiveHealth`), for the coin page's "sold 56% of buy". */
  devBoughtBps?: string | null;
  devSoldBps?: string | null;
  top10Bps?: number | null;
  /** The 25 largest wallets' share, by Top 10's rule. Only the coin page asks for it. */
  top25Bps?: number | null;
  sniperBps?: number | null;
  insiderBps?: number | null;
  bundledBps?: number | null;
  /** Bought minus sold in the picked window, in dollars. */
  netUsd?: number | null;
  /** Bonding-curve trading fees, in dollars. */
  feesUsd?: number | null;
  /** The launch curve's liquidity, in dollars. */
  liquidityUsd?: number | null;
  /** Held from before the live feed went stale or down: every figure from the feed says "old". */
  old?: boolean;
  /** Figures taken from the read rather than the feed: never "old", since the read is as fresh as the page. */
  fromRead?: Readonly<{ net?: true; dev?: true; top10?: true }>;
  /** The coin has no dev wallet (an ecosystem coin, a sale's coin): its Dev never has a figure. */
  noDev?: true;
  /** The read has no Top 10 share and its coverage is unclear. */
  top10Missing?: true;
  /** The indexer policy explicitly excludes this coin from holder tracking. */
  top10OutsideCoverage?: true;
  /**
   * The server's Top 10 leaves out the wallets blast-infra lists as services (`top10_excludes_services`). It is the
   * server's policy, not a figure, so a live frame's share keeps it: blast-infra ships the same exclusion first.
   */
  top10ExcludesServices?: true;
  /** The read has no net for this window and the frame carries no flow at all: a lapsed frame's quiet window is not this. */
  netUntracked?: true;
  /** A 1m or 5m net that a slice leaving the window made wrong: unknown until the next count. */
  netRolled?: true;
  /** A sale not trading yet, still open or ended: no trades, holders or dev to show. */
  inSale?: "open" | "ended";
}>;

/** A cent string as dollars; null for null, absent or unreadable. */
function usd(cents: string | null | undefined): number | null {
  if (cents == null) return null;
  const value = Number(cents);
  return Number.isFinite(value) ? value : null;
}

/**
 * The window's net: the frame's when it carries one and is the newer count, else the read's. A frame
 * whose window has rolled past it, or one older than the read, gives way to the read. A 1m or 5m net the
 * frame did not count over the trades its volume shows, or that a slice has left since, is added up from
 * the slices still in the window while the feed is live (`old`: it is not, so the clock proves nothing).
 */
function netOf(stat: LiveStat, window: HomeTrendingWindow, nowMs: number | undefined, row: ReadTraderStats | undefined, readNet: number | null, old: boolean): TraderHealth {
  const fromRead: TraderHealth = { ...readNetOf(row, window, readNet, stat.flow !== undefined), ...(readNet !== null && { fromRead: { net: true } }) };
  const flowAtMs = stat.flowAtMs;
  // A read's net counted after the frame wins; one without a figure (another window, unknown) never blanks the frame's.
  const readAtMs = readNet === null ? null : readNetAtMs(row);
  const staler = readAtMs !== null && flowAtMs !== undefined && readAtMs > flowAtMs;
  // A 1m or 5m net sums slices: once a slice it counted has left the window the sum is wrong, and may even have
  // the wrong sign. The net is unknown until a count made after that slice left.
  const buckets = stat.windows[window]?.buckets;
  const read: TraderHealth = sliceLeftSince(buckets, readAtMs ?? undefined, nowMs) ? { netRolled: true } : fromRead;
  const sent = staler ? undefined : flowNow(stat, window, nowMs);
  const live = usd(sent?.[2]);
  if (live !== null && !sliceLeftSince(buckets, flowAtMs, nowMs)) return { netUsd: live };
  const countedAtMs = stat.windows[window]?.atMs;
  const rolled = netOfSlices(old ? undefined : buckets, countedAtMs, readAtMs, nowMs);
  if (rolled !== null) return { netUsd: rolled };
  // The newest count knows of trades it cannot put in dollars: an older read's net, without them, is not the window's.
  if (sent && live === null) return {};
  if (live !== null) return read.netUsd != null ? read : { netRolled: true };
  return isOutdated(stat.windows[window], window, readAtMs) ? {} : read;
}

/** The frame's own count of a window; undefined once the window has rolled past the whole of it. */
function flowNow({ flow, flowAtMs }: LiveStat, window: HomeTrendingWindow, nowMs: number | undefined) {
  return nowMs !== undefined && flowAtMs !== undefined && nowMs > flowAtMs + HOME_WINDOW_MS[window] ? undefined : flow?.[window];
}

/** When the read counted its net. A server older than `net_as_of_ms` dates it by the activity window's end. */
function readNetAtMs(row: ReadTraderStats | undefined): number | null {
  return row?.trader_stats?.net_as_of_ms ?? row?.activity.to_ms ?? null;
}

/** The net of the slices still in the window, counted at `countedAtMs`; null when they do not say, or a read is newer. */
function netOfSlices(buckets: LiveWindow["buckets"], countedAtMs: number | undefined, readAtMs: number | null, nowMs: number | undefined): number | null {
  if (!buckets || countedAtMs === undefined || (readAtMs ?? 0) > countedAtMs) return null;
  return usd(rolledHomeLaneNet(buckets, nowMs ?? countedAtMs));
}

/** How long one slice of a window's volume is: ten seconds of the last minute, a minute of the last five. */
const sliceMs = (window: HomeTrendingWindow) => window === "1m" ? 10_000 : 60_000;

/** Whether a net read at `readAtMs` is older than what the stream says since: that it lost the window, or a slice that can hold a later trade. */
function isOutdated(live: LiveWindow | undefined, window: HomeTrendingWindow, readAtMs: number | null): boolean {
  if (live?.atMs === undefined || readAtMs === null || live.atMs <= readAtMs) return false;
  return live.withdrawn === true || live.buckets?.some(([until]) => until - HOME_WINDOW_MS[window] + sliceMs(window) > readAtMs) === true;
}

/** Whether a slice counted at `countedAtMs` (one still in the window then) has left it by `nowMs`. */
function sliceLeftSince(buckets: LiveWindow["buckets"], countedAtMs: number | undefined, nowMs: number | undefined): boolean {
  if (!buckets || countedAtMs === undefined || nowMs === undefined) return false;
  return buckets.some(([until]) => until >= countedAtMs && until < nowMs);
}

/** The read's side of a row's trader stats (`trader_stats`), and what it needs to place them. */
export type ReadTraderStats = Pick<AppHomeCoin, "trader_stats" | "sale" | "lifecycle"> & Partial<Pick<AppHomeCoin, "launch_id" | "presale_id" | "coin_type" | "curve_liquidity">> & HeldTraderStats & Readonly<{ activity: Pick<AppHomeCoin["activity"], "window" | "to_ms"> }>;

/**
 * The read's stats as shown now: held ones (`keepTraderStats`) only while they are at most `TRADER_STATS_HOLD_MS`
 * old, checked against the board's clock as it ticks, so they lapse even when no refresh lands. A row that carries
 * its own stats is as fresh as its page. With no clock they stand.
 */
function shownRead(row: ReadTraderStats | undefined, nowMs: number | undefined): ReadTraderStats | undefined {
  const asOfMs = row?.traderStatsAsOfMs;
  if (!row?.trader_stats || asOfMs === undefined || nowMs === undefined || nowMs - asOfMs <= TRADER_STATS_HOLD_MS) return row;
  const lapsed: { -readonly [Key in keyof ReadTraderStats]: ReadTraderStats[Key] } = { ...row };
  delete lapsed.trader_stats;
  return lapsed;
}

/**
 * The read's net for the shown window, marked untracked when the read counted this window and had no net for it, and
 * the frame carries no flow at all. A frame with a flow whose window has rolled past it went quiet: that says nothing.
 */
function readNetOf(row: ReadTraderStats | undefined, window: HomeTrendingWindow, readNet: number | null, frameFlow = false): TraderHealth {
  const untracked = !frameFlow && readNet === null && row?.activity.window === window && row.trader_stats?.net_usd === null;
  return { netUsd: readNet, ...(untracked && { netUntracked: true }) };
}

/**
 * The dev's share: the frame's when it carries one, else the read's last-known one. A frame without a figure never
 * clears the read's: the frames of a coin whose launcher is no longer its dev carry no sale, and may carry no share.
 */
function devShare(stat: LiveStat | undefined, row: ReadTraderStats | undefined): TraderHealth {
  const read = row?.trader_stats;
  const live = stat?.dev;
  if (live && (live.bps !== null || live.sold !== null)) return {
    devBps: live.bps ?? read?.dev?.bps ?? null, devSold: live.sold ?? read?.dev?.sold ?? null,
    ...(live.boughtBps !== undefined && { devBoughtBps: live.boughtBps, devSoldBps: live.soldBps }),
  };
  if (!read) return {};
  if (read.dev === null) return { noDev: true };
  return { devBps: read.dev.bps, devSold: read.dev.sold, fromRead: { dev: true } };
}

/** Prefer a measured share. When it is absent, give the reason only when the policy supports it. */
function top10Share(stat: LiveStat | undefined, row: ReadTraderStats | undefined, excludesServices: boolean): TraderHealth {
  const share = top10Figure(stat, row);
  return excludesServices ? { ...share, top10ExcludesServices: true } : share;
}

function top10Figure(stat: LiveStat | undefined, row: ReadTraderStats | undefined): TraderHealth {
  if (stat?.top10Bps !== undefined) return { top10Bps: stat.top10Bps };
  const read = row?.trader_stats;
  if (read && read.top10_bps !== null) return { top10Bps: read.top10_bps, ...(read.top25_bps !== undefined && { top25Bps: read.top25_bps }), fromRead: { top10: true } };
  if (outsideTop10Coverage(row)) return { top10OutsideCoverage: true };
  return read ? { top10Missing: true } : {};
}

function outsideTop10Coverage(row: ReadTraderStats | undefined): boolean {
  if (row?.launch_id !== null || row.presale_id !== null || row.coin_type === undefined) return false;
  const coin = coreCoin(row.coin_type);
  return coin !== undefined && "holderCoverage" in coin && coin.holderCoverage === "untracked";
}

/** Each part's figures, with the read-sourced flags of all parts kept together. */
function merged(...parts: readonly TraderHealth[]): TraderHealth {
  const fromRead: NonNullable<TraderHealth["fromRead"]> = Object.assign({}, ...parts.map((part) => part.fromRead));
  const health: { -readonly [Key in keyof TraderHealth]: TraderHealth[Key] } = Object.assign({}, ...parts);
  delete health.fromRead;
  return Object.keys(fromRead).length > 0 ? { ...health, fromRead } : health;
}

/**
 * The money in the curve as the feed has it. It leaves with graduation, which the feed says before the row's next
 * read: null then, so the read's older figure never stands in. Absent while the feed does not know it, and once a
 * later read has its own figure.
 */
function curveMoney(stat: LiveStat, row: ReadTraderStats | undefined): Pick<TraderHealth, "liquidityUsd"> {
  if (stat.lifecycle === "migrated") return { liquidityUsd: null };
  if (row?.curve_liquidity && stat.liquidityAtMs !== undefined && row.activity.to_ms > stat.liquidityAtMs) return {};
  const liquidityUsd = usd(stat.liquidityUsd);
  return liquidityUsd === null ? {} : { liquidityUsd };
}

/**
 * The one place trader stats enter Home: the lane feed's shares, liquidity, fees and each window's
 * net flow, already in dollars, over the read's last-known values (`trader_stats`), so a quiet coin
 * shows them before its next frame. A frame's figure always wins over the read's. Each field is
 * optional: a missing one shows nothing.
 *
 * The frame's net is the tape's over every pool of the coin, so it stands on and past the curve.
 * A window's live net gives way to the read's once the window has rolled past the count
 * (`flowAtMs`), since the feed sends no frame for a window that empties. `old` marks figures held
 * from the feed while it is not live.
 */
export function traderHealthOf(stat: LiveStat | undefined, window: HomeTrendingWindow, nowMs: number | undefined, old = false, held?: ReadTraderStats): TraderHealth {
  const row = shownRead(held, nowMs);
  if (row?.sale && row.lifecycle !== "migrated") return { inSale: nowMs !== undefined && nowMs < row.sale.end_ms ? "open" : "ended" };
  const read = row?.trader_stats;
  const readNet = read && row.activity.window === window ? usd(read.net_usd) : null;
  // The rule is read from the held row even once its figures lapse: it is the server's policy, not a figure.
  const top10 = top10Share(stat, row, held?.trader_stats?.top10_excludes_services === true);
  if (!stat) return read ? merged(devShare(undefined, row), top10, readNetOf(row, window, readNet)) : top10;
  return merged(devShare(stat, row), top10, netOf(stat, window, nowMs, row, readNet, old), {
    ...(stat.sniperBps !== undefined && { sniperBps: stat.sniperBps }),
    ...(stat.insiderBps !== undefined && { insiderBps: stat.insiderBps }),
    ...(stat.bundledBps !== undefined && { bundledBps: stat.bundledBps }),
    feesUsd: usd(stat.feesUsd),
    ...curveMoney(stat, held),
    ...(old && { old: true }),
  });
}

/** A window's trade count: the total, and its buys and sells when they are known. */
export type WindowTrades = Readonly<{ total: number; buys?: number; sells?: number }>;

export type StatFigures = Readonly<{
  window: HomeTrendingWindow;
  /** Trades in the window (`windowTrades`), the same count the List's Trades column shows. */
  trades?: WindowTrades | null;
  health?: TraderHealth;
  /** The pool liquidity as shown, with its dollars for sorting. */
  liquidity?: Readonly<{ text: string; label: string; usd: number }>;
  /** The real money in the bonding curve as the read had it, until the live feed sends its own. */
  curveUsd?: number | null;
}>;

const counted = (count: number) => count.toLocaleString("en-US");
const plural = (count: number, one: string, many: string) => `${counted(count)} ${count === 1 ? one : many}`;

function txStat(trades: WindowTrades | null | undefined, period: string): CoinStat | undefined {
  if (!trades || trades.total <= 0) return undefined;
  const said = `${plural(trades.total, "trade", "trades")} in the last ${period}`;
  const sides = trades.buys !== undefined && trades.sells !== undefined ? `: ${plural(trades.buys, "buy", "buys")}, ${plural(trades.sells, "sell", "sells")}` : "";
  return { text: countText(trades.total), value: trades.total, say: `${said}${sides}` };
}

/** A live figure held from before the feed stopped: it says "old", on screen and aloud. */
function held(stat: CoinStat | undefined, old: boolean | undefined): CoinStat | undefined {
  return stat && old && !stat.none ? { ...stat, say: `${stat.say}, an older figure while the feed syncs`, old: true } : stat;
}

/** Whole dollars or cents, short; nothing for nothing, and a sub-cent amount is nothing too, never "$0". */
function dollars(usd: number | null | undefined): string | null {
  if (usd == null || !Number.isFinite(usd) || Math.abs(usd) < 0.01) return null;
  const text = readableUsd(Math.abs(usd).toFixed(2));
  return text.startsWith("$") ? text : null;
}

/** A stat with no figure for a known reason: nothing drawn, the reason spoken and in a hover title. */
function none(say: string): CoinStat {
  return { text: "", value: 0, say, none: true };
}

const IN_SALE = { open: "Trading opens after the sale", ended: "Not trading yet" } as const;

function netStat(usd: number | null | undefined, period: string, trades: WindowTrades | null | undefined, untracked: true | undefined, rolled?: true): CoinStat | undefined {
  if (usd == null && untracked) return none("Net flow for this coin is on its way");
  if (usd == null && rolled) return none(`Net flow for the last ${period} updates with the next trade`);
  const net = dollars(usd);
  if (usd != null && net === null) return none(trades && trades.total > 0 ? `Buys and sells even over the last ${period}` : `No trades in the last ${period}`);
  if (net === null || usd == null) return undefined;
  const up = usd > 0;
  return { text: `${up ? "+" : "−"}${net}`, value: usd, tone: up ? "up" : "down", say: `Net ${up ? "buying" : "selling"} ${net} in the last ${period}` };
}

function share(bps: number | null | undefined, say: (text: string) => string): CoinStat | undefined {
  const text = shareText(bps);
  if (text === null || bps == null) return undefined;
  return { text, value: bps, say: say(text) };
}

function devStat(health: TraderHealth): CoinStat | undefined {
  // A sold dev is the riskiest dev: it sorts past any share the dev could still hold.
  if (health.devSold === true) return { text: "Dev sold", value: 10_001, sold: true, say: "The dev has sold" };
  if (health.noDev) return none("No known Dev wallet");
  // A floored zero is a measured share, not a gap: the coin page shows it as 0% and so does Home's card.
  if (health.devBps === 0) return { text: "0%", value: 0, zero: true, say: "The dev holds less than 0.01%" };
  return share(health.devBps, (text) => `The dev holds ${text}`);
}

function top10Stat(health: TraderHealth): CoinStat | undefined {
  if (health.top10OutsideCoverage) return none("Top 10 shows for coins launched on Blast");
  if (health.top10Missing) return none("No Top 10 share for this coin yet");
  // Shares are floored basis points: 0 is under 0.01%, not proof of none. It is still a reading, so the card shows it.
  const stat = health.top10Bps === 0
    ? { text: "0%", value: 0, zero: true as const, say: "Top 10 holders own less than 0.01%" }
    : share(health.top10Bps, (text) => `Top 10 holders own ${text}`);
  return stat && health.top10ExcludesServices ? { ...stat, say: `${stat.say}, service wallets left out`, excludesServices: true } : stat;
}

/**
 * The 25 largest wallets' share, drawn under Top 10's. Top 10 and Top 25 can come from different reads, so a Top 25
 * below its own Top 10 is two moments, not a figure: it waits for the next one. Undefined when no read carries the
 * field at all (a server older than it), so no line is drawn for a figure that cannot come.
 */
export function top25Stat({ top10Bps, top25Bps, top10ExcludesServices }: TraderHealth): CoinStat | undefined {
  if (top25Bps === undefined) return undefined;
  const stat = top25Bps != null && top10Bps != null && top25Bps < top10Bps ? undefined
    : top25Bps === 0 ? { text: "0%", value: 0, zero: true as const, say: "Top 25 holders own less than 0.01%" }
    : share(top25Bps, (text) => `Top 25 holders own ${text}`);
  if (!stat) return none("No Top 25 share for this coin yet");
  return top10ExcludesServices ? { ...stat, say: `${stat.say}, service wallets left out` } : stat;
}

/**
 * The real money a seller can sell into: the pool's when the coin has one, else what buyers paid into its
 * bonding curve, from the feed or the read. A curve's virtual reserve is never counted.
 */
function liquidityStat({ liquidity, curveUsd, health = {} }: Pick<StatFigures, "liquidity" | "curveUsd" | "health">): CoinStat | undefined {
  if (liquidity && liquidity.usd > 0) return { text: liquidity.text, value: liquidity.usd, say: liquidity.label };
  const usd = health.liquidityUsd === undefined ? curveUsd : health.liquidityUsd;
  const text = dollars(usd);
  if (text === null || usd == null || usd <= 0) return undefined;
  return held({ text, value: usd, say: `Real money in the bonding curve: ${text}` }, health.old && health.liquidityUsd != null);
}

/** The rest of the phone Stats list: risk shares, liquidity, fees and pros. */
function extraStats(row: Pick<AppHomeCoin, "pro_traders">, health: TraderHealth, money: Pick<StatFigures, "liquidity" | "curveUsd">): CoinStats {
  const fees = dollars(health.feesUsd);
  const pros = row.pro_traders;
  const old = health.old;
  return {
    snipers: held(share(health.sniperBps, (text) => `Snipers hold ${text}`), old),
    insiders: held(share(health.insiderBps, (text) => `Insiders hold ${text}`), old),
    bundled: held(share(health.bundledBps, (text) => `Wallets that got it from a sniper hold ${text}`), old),
    liq: liquidityStat({ ...money, health }),
    fees: held(fees !== null && health.feesUsd != null && health.feesUsd > 0 ? { text: fees, value: health.feesUsd, say: `${fees} in trading fees` } : undefined, old),
    pros: pros != null && pros > 0 ? { text: countText(pros), value: pros, say: `${plural(pros, "top trader holds", "top traders hold")} it` } : undefined,
  };
}

/** Only the stats that have something to say. */
function present(stats: CoinStats): CoinStats {
  return Object.fromEntries(Object.entries(stats).filter(([, stat]) => stat !== undefined)) as CoinStats;
}

/** The trader stats a coin has right now; a stat with nothing to say is left out. */
export function coinStatsOf(row: Pick<AppHomeCoin, "pro_traders">, { window, trades, health = {}, liquidity, curveUsd }: StatFigures): CoinStats {
  const period = SPOKEN_WINDOW[window];
  // A sale not trading yet has none of these; a figure from the read is never "old".
  const shown = (stat: CoinStat | undefined, fromRead: true | undefined) => health.inSale ? none(IN_SALE[health.inSale]) : held(stat, health.old && !fromRead);
  return present({
    tx: txStat(trades, period),
    net: shown(netStat(health.netUsd, period, trades, health.netUntracked, health.netRolled), health.fromRead?.net),
    top10: shown(top10Stat(health), health.fromRead?.top10),
    dev: shown(devStat(health), health.fromRead?.dev),
    ...extraStats(row, health, { liquidity, curveUsd }),
  });
}

/** X followers in words ("48K followers", "1 follower"); absent when unknown or none. */
function followersText(count: number | null | undefined): string | undefined {
  return count != null && count > 0 ? `${count < 10_000 ? count.toLocaleString("en-US") : shortQty(count)} ${count === 1 ? "follower" : "followers"}` : undefined;
}

/** "4 launches · 1 graduated", "1 launch"; absent with no earlier launch. */
function launchesText(launches: number, graduated: number): string | undefined {
  if (launches <= 0) return undefined;
  return graduated > 0 ? `${plural(launches, "launch", "launches")} · ${graduated.toLocaleString("en-US")} graduated` : plural(launches, "launch", "launches");
}

/**
 * The creator line: the linked X handle, else the Blast callsign, else the wallet shortened (with
 * a copy control). Unknown creator (null, or absent from an older server) shows nothing.
 */
export function creatorView(creator: AppHomeCoin["creator"], madeFor?: AppHomeCoin["made_for"]): CoinCreator | undefined {
  if (!creator) return madeFor ? madeForView(madeFor) : undefined;
  const handle = creator.x_handle ? `@${creator.x_handle}` : creator.callsign;
  const name = handle ?? shortAddress(creator.address);
  const followers = followersText(creator.x_followers);
  const launches = launchesText(creator.launches, creator.graduated);
  const said = [`by ${handle ?? `wallet ${name}`}`, ...(followers ? [followers] : []), ...(launches ? [`earlier ${launches.replace(" · ", ", ")}`] : [])];
  return {
    name,
    avatar: creator.avatar_url,
    address: creator.address,
    named: handle !== null,
    ...(launches && { launches }),
    say: said.join(", "),
  };
}

/**
 * A coin launched for an X account that has not claimed it yet: "for @handle", with that account's
 * followers and earlier launches. The server sends it only with a known handle, never a raw X id.
 */
function madeForView(madeFor: NonNullable<AppHomeCoin["made_for"]>): CoinCreator {
  const name = `@${madeFor.x_handle}`;
  const followers = followersText(madeFor.x_followers);
  const launches = launchesText(madeFor.launches, madeFor.graduated);
  const said = [`for ${name}`, ...(followers ? [followers] : []), ...(launches ? [`earlier ${launches.replace(" · ", ", ")}`] : [])];
  return {
    name,
    avatar: null,
    named: true,
    madeFor: true,
    ...(launches && { launches }),
    say: said.join(", "),
  };
}
