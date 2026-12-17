import { launchProgressBps } from "@interest-protocol/blast-launchpad-sdk";
import { SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";

type Details = {
  coinType?: string;
  digest?: string | null;
  actor?: string | null;
  coinAtoms?: string | null;
  coinDecimals?: number | null;
  venue?: string | null;
  cap?: string | null;
  usd?: string | null;
  // Meme atoms the contract set aside to burn with this sale (`Sold.pending_burn`).
  burn?: string | null;
};

export type Row = Details & {
  source: string;
  ms: string;
  launch: string;
  presale?: boolean;
  symbol: string | null;
  logo?: string | null;
  event: "LaunchCreated" | "Migrated" | "Bought" | "Sold" | "OpeningRoundDelivered" | null;
  opening: boolean;
  reserve: string | null;
  target: string | null;
  side: "trade_buy" | "trade_sell" | null;
  amount: string | null;
  quote: string | null;
  quoteType: string | null;
  decimals: number | null;
};

export type State = { peak: number; progress: number; graduated: boolean };
export type Trade = Details & {
  source?: string;
  day?: { volume: string | null; buys: number; repeat: boolean };
  side: "buy" | "fill";
  amount: string | null;
  unit: string | null;
  decimals: number | null;
  asset: string | null;
  buyUsd?: number;
};
// `total` is every coin this launch has burned up to and including this sale.
// It is read when the post is delivered, so older queued posts simply lack it.
export type Burn = { atoms: string; decimals: number; total?: string };
export type Post = {
  source: string;
  ms: number;
  launch: string;
  presale?: boolean;
  symbol: string;
  logo?: string;
  coinType?: string;
  digest?: string | null;
  lock?: import("./vesting.ts").Lock;
  kind: "vesting" | "launch" | "opening" | "graduated" | "level" | "trade" | "burn";
  level?: number;
  trade?: Trade;
  burn?: Burn;
  progress?: number;
};

export function logoUrl(value: string | null | undefined, host?: string) {
  const match = value?.match(/^https:\/\/([a-z0-9-]+\.public\.blob\.vercel-storage\.com)\/create-logos\/(?:[0-9a-f-]{36}\/)?[a-f0-9]{64}\.webp$/);
  if (host && match?.[1] === host) return value ?? undefined;
}

function ticker(value: string | null): string | null {
  return value && /^[A-Za-z0-9_]{1,16}$/.test(value) ? value : null;
}

export function progress(reserve: string | null, target: string | null): number | undefined {
  if (reserve === null || !target || BigInt(target) <= 0n) return;
  return Number(launchProgressBps({ lifecycle: "Live", realQuoteReserve: BigInt(reserve), graduationTarget: BigInt(target) }));
}

// A buy or opening fill under $10 is never posted, in any quote coin: tiny
// repeated buys flooded the groups. A sale burns coins at a $1 floor.
export const BUY_MIN_USD = 10;
const BURN_MIN_USD = 1;

// Check the integer part of the indexed decimal before rounding for display.
// A missing price cannot establish that the trade meets its minimum.
function meetsMinimum(usd: string | null | undefined, floor: number): usd is string {
  return !!usd && /^\d+(?:\.\d+)?$/.test(usd) && BigInt(usd.split(".")[0]) >= BigInt(floor);
}

// A pot's Bought can move progress but has no trader. Deliveries
// are opening fills, never another buy of the same pot.
function tradeOf(row: Row): Trade | undefined {
  if (row.side !== "trade_buy" || !meetsMinimum(row.usd, BUY_MIN_USD)) return;
  const side = row.event === "OpeningRoundDelivered" ? "fill" : "buy";
  const usd = Number(row.usd.split(".")[0]);
  return {
    side, buyUsd: side === "buy" && Number.isSafeInteger(usd) && usd > 0 ? usd : undefined,
    source: row.source, actor: row.actor, cap: row.cap, usd: row.usd, venue: row.venue,
    coinAtoms: row.coinAtoms, coinDecimals: row.coinDecimals,
    amount: row.amount, decimals: row.decimals, unit: ticker(row.quote), asset: row.quoteType,
  };
}

// Only a coin with a sell burn reports one. The contract sets the burn aside
// until graduation, but it can never come back, so it is announced as burned.
// Dust sales stay quiet, like dust buys.
function burnOf(row: Row): Burn | undefined {
  const { burn, coinDecimals } = row;
  if (row.event !== "Sold" || !burn || !/^[1-9]\d*$/.test(burn) || !meetsMinimum(row.usd, BURN_MIN_USD) ||
      coinDecimals == null || !Number.isInteger(coinDecimals) || coinDecimals < 0 || coinDecimals > 38) return;
  return { atoms: burn, decimals: coinDecimals };
}

const levels = [10000, 9000, 6000];
function advance(row: Row, state: State) {
  const bps = state.graduated ? undefined : progress(row.reserve, row.target);
  if (bps === undefined) return { bps, level: undefined };
  const level = levels.find((threshold) => state.peak < threshold && bps >= threshold);
  state.progress = bps;
  state.peak = Math.max(state.peak, bps);
  return { bps, level };
}

function appendTrade(posts: Post[], base: Omit<Post, "kind">, row: Row, state: State, initial?: Post) {
  // A feed may first encounter a migrated presale on a later trade.
  if (row.presale) state.graduated = true;
  // Sales can invalidate a pending milestone, but never announce one.
  // A sale is never a post of its own. Only the coins it burns are.
  const { bps, level } = advance(row, state);
  if (row.event === "Sold" || row.side === "trade_sell") {
    const burn = burnOf(row);
    if (burn) posts.push({ ...base, kind: "burn", burn, progress: state.graduated ? undefined : bps });
    return;
  }
  const trade = tradeOf(row);
  if (initial && trade?.side === "buy" && !initial.trade) {
    initial.trade = trade;
    initial.progress = bps;
    if (level) posts.push({ ...base, kind: "level", level, progress: bps });
  } else if (level || trade) {
    posts.push({ ...base, kind: level ? "level" : "trade", trade, level, progress: bps });
  }
}

function basePost(row: Row, host?: string) {
  const { launch, source } = row;
  const symbol = ticker(row.symbol);
  return {
    coinType: row.coinType, digest: row.digest, presale: row.presale,
    logo: logoUrl(row.logo, host), source, ms: Number(row.ms), launch,
    symbol: symbol ? `$${symbol}` : `${launch.slice(0, 6)}…${launch.slice(-4)}`,
  };
}

// One pass holds whole checkpoints, including every row of a launch transaction.
export function project(rows: Row[], states: Map<string, State>, host?: string): Post[] {
  const posts: Post[] = [];
  const created = new Map<string, Post>();
  for (const row of rows) {
    const { launch, event, source } = row;
    if (!SUI_OBJECT_ID_PATTERN.test(launch)) continue;
    const state = states.get(launch) ?? { peak: 0, progress: 0, graduated: false };
    states.set(launch, state);
    const base = basePost(row, host);
    const transaction = `${launch}/${source.split(":").slice(0, 2).join(":")}`;
    if (event === "LaunchCreated") {
      const post: Post = { ...base, kind: row.opening ? "opening" : "launch" };
      created.set(transaction, post);
      posts.push(post);
      continue;
    }
    if (event === "Migrated") {
      if (!state.graduated) posts.push({ ...base, kind: "graduated" });
      state.graduated = true;
      continue;
    }

    appendTrade(posts, base, row, state, created.get(transaction));
    if (row.side === "trade_buy") created.delete(transaction);
  }
  return posts;
}

export function priority(post: Post): number {
  return post.kind === "trade" ? 2 : post.kind === "level" || post.kind === "burn" ? 1 : 0;
}

// The previous worker may have left sales in the durable queue.
export type QueuedPost = Omit<Post, "trade"> & { trade?: Trade | { side: "sell" } };

// A pending milestone can be overtaken by a sell or migration before delivery.
// Keep the original trade in the recap even when its headline expires.
export function current(queued: QueuedPost, state: State): Post | undefined {
  const { trade } = queued;
  if (trade?.side === "sell") return;
  // Preserve a launch or milestone while removing an old trade under the minimum.
  const allowed = trade && meetsMinimum(trade.usd, BUY_MIN_USD) ? trade : undefined;
  if (queued.kind === "trade" && !allowed) return;
  const post: Post = { ...queued, trade: allowed };
  if (state.graduated && post.kind === "trade") return { ...post, progress: undefined };
  if (!post.level) return post;
  const highest = levels.find((level) => state.peak >= level);
  if (!state.graduated && state.progress >= post.level && highest === post.level) return post;
  return post.trade ? { ...post, kind: "trade", level: undefined, progress: undefined } : undefined;
}
