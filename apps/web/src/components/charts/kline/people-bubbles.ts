import { dollarsText, servedUsd, shortAddress } from "@blast/core/lib/format.ts";
import { isActivityTrade, type ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { TRADER_PROFILES_LIMIT, traderProfilesSchema, type TraderProfile, type TraderProfileRequest } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { NAME_MS, SURE_MS } from "#web/components/launchpad/activity/name-age.ts";
import { tradeWalletLabels, WALLET_LABELS, type WalletLabel } from "#web/components/launchpad/activity/wallet-labels.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { HOME_CHART_TRADES_MAX, type HomeChartTrade } from "@blast/core/web/contracts/coin-market.ts";
import type { Bar } from "./kline-model.ts";
import { SIDESTEP, type NameBox } from "./trader-marks.ts";

type TraderIdentity = Readonly<{ address: string; profile?: never } | { address: null; profile: TraderProfile }>;

/** One trade by a wallet or public profile. `id` is the activity row's position, unique per event. */
export type PersonTrade = TraderIdentity & Readonly<{
  anonymous?: true; id: string; timestampMs: number; side: "buy" | "sell"; usd: number | null; labels: readonly WalletLabel[];
  /** The fill in atoms of the quote coin and of the coin, when the source carries them: the card prints the quote amount and the cap at the trade. */
  quote?: bigint | null; meme?: bigint | null;
}>;

/**
 * One trader's trades in one direction, on one bar or a short run of bars (`MERGE_BARS`), drawn as one marker on the
 * bar the run started. `bought`/`sold` are USD, null when a trade's size is unknown; only one of them is set.
 */
export type Person = TraderIdentity & Readonly<{
  bar: number;
  /** Net side, the ring's colour: a wallet that bought at least as much as it sold is a buyer. */
  side: "buy" | "sell";
  /** The bar's high and low (shown unit): the bubble sits clear of the candle. */
  high: number;
  low: number;
  bought: number | null;
  sold: number | null;
  buys: number;
  sells: number;
  labels: readonly WalletLabel[];
  own: boolean;
  /** Someone the viewer follows. */
  followed: boolean;
  firstMs: number;
  lastMs: number;
  /** Every trade merged into this marker, newest first. */
  trades: readonly PersonTrade[];
}>;

/** What a fill paid, in dollars at the paying coin's price now, for a trade served without its own. Null when either is unknown. */
export function dollarsNow(quote: bigint | null | undefined, quoteDecimals: number | null, quoteUsd: string | null): number | null {
  if (quote == null || quoteDecimals === null || !quoteUsd) return null;
  const usd = Number(shiftDecimal(quote.toString(), -quoteDecimals)) * Number(quoteUsd);
  return Number.isFinite(usd) ? usd : null;
}

/** Trades from the activity rows, sized in USD (the indexer's figure, else quote × the quote's USD price). */
export function personTrades(rows: readonly ActivityRow[], deployer: string | null, quoteDecimals: number | null, quoteUsd: string | null): PersonTrade[] {
  return rows.flatMap((row): PersonTrade[] => {
    if (!row.actor || !isActivityTrade(row)) return [];
    const quote = row.amounts.quote;
    let usd: number | null = null;
    if (row.volumeUsd !== undefined) usd = servedUsd(row.volumeUsd, quote);
    else if (row.actor !== deployer) usd = dollarsNow(quote, quoteDecimals, quoteUsd);
    const side = row.kind === "curve_buy" || row.kind === "venue_buy" ? "buy" : "sell";
    return [{ id: row.position, address: row.actor, timestampMs: row.timestampMs, side, usd: usd !== null && Number.isFinite(usd) ? usd : null, labels: tradeWalletLabels(row, deployer),
      quote: quote ?? null, meme: row.amounts.meme ?? null }];
  });
}

/** Keep a bounded set when the activity list rolls past a launcher's trades. */
export function retainCreatorTrades(previous: readonly PersonTrade[], trades: readonly PersonTrade[]): readonly PersonTrade[] {
  const creators = trades.filter(t => t.labels.includes("deployer"));
  if (!creators.length) return previous;
  const byId = new Map(previous.map(t => [t.id, t]));
  for (const trade of creators) byId.set(trade.id, trade);
  return [...byId.values()].sort((a, b) => b.timestampMs - a.timestampMs).slice(0, HOME_CHART_TRADES_MAX);
}

/** Match events by their full cursor. The public history owns naming and execution
 * dollars for covered events, including unknown dollars. Preserve live labels.
 * `sure`: it was read lately enough for the names in it to stand. */
export function includeCreatorTrades(activity: readonly PersonTrade[], history: readonly HomeChartTrade[] | undefined, launcher: string | null, retained: readonly PersonTrade[] = [], sure = true): readonly PersonTrade[] {
  if (!launcher) return activity;
  const merged = new Map([...retained, ...activity].map(trade => [trade.id, trade]));
  for (const trade of history ?? []) {
    const id = trade.entry_id.slice(2);
    const { actor } = trade;
    if (actor.type === "address" && actor.address !== launcher) continue;
    const live = merged.get(id);
    if (live && !live.labels.includes("deployer")) continue;
    const identity = actor.type === "account" && sure
      ? { address: null, profile: { callsign: actor.callsign, avatarUrl: actor.avatar_url } }
      : { address: launcher, anonymous: true as const };
    merged.set(id, { ...identity, id, timestampMs: trade.timestamp_ms, side: trade.side, labels: live?.labels ?? ["deployer"],
      usd: trade.usd === null ? null : servedUsd(trade.usd, trade.quote_atoms), quote: BigInt(trade.quote_atoms), meme: BigInt(trade.coin_atoms) });
  }
  return [...merged.values()];
}

/** Dev trades belong to the launch chart independently of the optional trader layer. */
export function visibleTrades(trades: readonly PersonTrade[], showTraders: boolean, showDev = true) {
  if (showTraders && showDev) return trades;
  return trades.filter(trade => trade.labels.includes("deployer") ? showDev : showTraders);
}

/** A trader's dollars as the bubbles print them; under a cent by `dollarsText`, so a real trade never reads `$0`. */
export function tradeUsd(value: number | null): string {
  if (value === null) return "—";
  return value > 0 && value < 0.01 ? dollarsText(value) : readableUsd(value.toFixed(6));
}

const LABEL_ORDER = Object.keys(WALLET_LABELS) as WalletLabel[];

/** The bar each trade fell in (the newest bar starting at or before it), or null before the first bar. */
function barIndex(bars: readonly Bar[], timestampMs: number): number | null {
  let low = 0, high = bars.length - 1, found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (bars[middle]!.timestamp <= timestampMs) { found = middle; low = middle + 1; } else high = middle - 1;
  }
  return found < 0 ? null : found;
}

const addUsd = (total: number | null, usd: number | null) => total === null || usd === null ? null : total + usd;

/**
 * Whether a trade is the viewer's own: from one of their account's wallets, or under their account's name. A read that
 * names its traders sends the name in place of the wallet, so a wallet match alone would lose the viewer's trade.
 */
export function isOwnTrade(trader: TraderIdentity, wallets: ReadonlySet<string>, callsign: string | undefined): boolean {
  return trader.address === null ? trader.profile.callsign === callsign : wallets.has(trader.address.toLowerCase());
}

export function traderKey(trader: TraderIdentity) {
  return trader.address ?? trader.profile.callsign;
}

/** A wallet's trades in the same direction this many bars apart or closer share one marker, so repeat buys read as one. */
export const MERGE_BARS = 3;

/**
 * One marker per trader and direction for each run of nearby bars: a wallet's buys within `MERGE_BARS` of the bar its
 * run started on join that marker, with a count and a total; its sells form their own. Coin-wide trades land only on
 * the bar for their own time bucket.
 */
export function barPeople(trades: readonly PersonTrade[], bars: readonly Bar[], own: ReadonlySet<string>, callsign?: string, interval?: CandleInterval, followed: (trade: PersonTrade) => boolean = () => false): Person[] {
  type Held = { identity: TraderIdentity; index: number; side: Person["side"]; total: number | null; count: number; labels: Set<WalletLabel>; firstMs: number; lastMs: number; trades: PersonTrade[] };
  const held: Held[] = [];
  const open = new Map<string, Held>();
  for (const trade of [...trades].sort((a, b) => a.timestampMs - b.timestampMs)) {
    const index = barIndex(bars, trade.timestampMs);
    if (index === null || (interval && bars[index]!.timestamp !== candleBucketStart(interval, trade.timestampMs))) continue;
    // One launcher per launch, even when only some events have public profiles.
    const key = `${trade.labels.includes("deployer") ? "@launcher" : traderKey(trade)}:${trade.side}`;
    let person = open.get(key);
    if (!person || index - person.index >= MERGE_BARS) {
      person = {
        identity: trade.address === null ? { address: null, profile: trade.profile } : { address: trade.address },
        index, side: trade.side, total: 0, count: 0, labels: new Set(), firstMs: trade.timestampMs, lastMs: trade.timestampMs, trades: [],
      };
      open.set(key, person);
      held.push(person);
    }
    // A named event cannot reveal its account for a trade before naming.
    if (trade.address !== null) person.identity = { address: trade.address };
    person.count++;
    person.total = addUsd(person.total, trade.usd);
    person.trades.push(trade);
    for (const label of trade.labels) person.labels.add(label);
    person.lastMs = Math.max(person.lastMs, trade.timestampMs);
  }
  const people = held.map((person): Person => {
    const bar = bars[person.index]!;
    const buy = person.side === "buy";
    return {
      ...person.identity, bar: bar.timestamp, side: person.side, high: bar.high, low: bar.low,
      bought: buy ? person.total : null, sold: buy ? null : person.total, buys: buy ? person.count : 0, sells: buy ? 0 : person.count,
      labels: LABEL_ORDER.filter((label) => person.labels.has(label)),
      own: isOwnTrade(person.identity, own, callsign),
      followed: followed(person.trades[0]!),
      firstMs: person.firstMs,
      lastMs: person.lastMs,
      trades: [...person.trades].sort((a, b) => b.timestampMs - a.timestampMs),
    };
  });
  return people.sort((a, b) => priority(b) - priority(a) || b.lastMs - a.lastMs);
}

/** A marker's key: one per trader, direction and run start. */
export function personKey(person: Pick<Person, "bar" | "side"> & TraderIdentity) {
  return `${person.bar}:${traderKey(person)}:${person.side}`;
}

function priority(person: Person): number {
  return person.own ? 2 : Number(isDev(person));
}

/** A bar on screen: its x, and the y of its high (`top`) and low (`bottom`), in px. */
export type BarSpan = Readonly<{ x: number; top: number; bottom: number }>;

/** A dev pin's size in px (its 1.25rem circle) and the room it keeps from its candle and the plot's floor. */
export const DEV_PIN = 20;
const PIN_GAP = 2;

/**
 * A dev pin's top in px at column `x`: on the plot's floor under its candles, lifted over candles that reach the
 * floor, or null when no room is left above them. Every candle the 20px pin spans counts, its neighbours' too, so a
 * pin never covers a candle.
 */
export function devPinTop(spans: readonly BarSpan[], x: number, height: number, topInset = 0, halfBar = 0): number | null {
  const under = spans.filter(span => Math.abs(span.x - x) < DEV_PIN / 2 + halfBar + PIN_GAP);
  const floor = height - DEV_PIN - 4;
  if (under.every(span => span.bottom + PIN_GAP <= floor)) return floor;
  const lifted = Math.min(...under.map(span => span.top)) - PIN_GAP - DEV_PIN;
  return lifted >= topInset ? lifted : null;
}
/** The chart's legend over the floor's left, in the price pane's px: how far right it reaches and where its top is. */
export type LegendBox = Readonly<{ right: number; top: number }>;
/**
 * The floor a dev pin at column `x` stands on, as the height `devPinTop` takes: just over the legend where the pin
 * would touch it, else the pane's own. A legend below the price pane (its own volume pane) is no obstacle.
 */
export function pinFloor(legend: LegendBox | null, x: number, height: number): number {
  return legend && legend.top < height && x < legend.right + DEV_PIN / 2 ? legend.top + 2 : height;
}
/** Space between a mark's face and the candle it belongs to, in faces: a quarter, so a mark sits right beside its candle. */
export const GAP = .25;
/** Px of the ring drawn around each face. */
export const RING = 2;
/** Empty px between two marks. */
const SPACING = 2;
/** Px over the highest candle, and under the lowest, that the chart writes its price in. */
const EDGE_PRICE = 14;
/** Px from the candle to that price's text. */
const EDGE_PRICE_START = 10;
/** Px the trade count reaches past the ring, up and to the right; each figure after the first adds its own width. */
const BADGE = 4;
const FIGURE = 7;
/** The trade count as a mark shows it; null for a single trade. */
export const countText = (trades: number) => trades < 2 ? null : trades > 99 ? "99+" : String(trades);
/** Marks in view at most: past this the smallest groups join their neighbours, so the chart shows the big trades and not a crowd. */
export const MOST_MARKS = { wide: 20, narrow: 10 } as const;
/** A mark's dollars stand beside it from this total on. */
export const DOLLARS_FROM = 1_000;
/** The dollars' box in px: a 12 px bold line, and the empty px between it and its mark on every side. */
const LABEL = { height: 14, gap: 4 } as const;
/** Px the dollars take, no less than any font draws: a figure or "$" 8, a point 4, "K" 9, "M" and "B" 11. */
const labelWidth = (text: string) => [...text].reduce((sum, sign) => sum + (sign === "." ? 4 : sign === "K" ? 9 : /[A-Z]/.test(sign) ? 11 : 8), 0);

/** Px the chart keeps free over its highest price, so one mark fits there: its gap, its face, and its count or the touch target around it. */
export const bubbleHeadroom = (face: number, hit = face) => Math.ceil(Math.max(face * GAP, EDGE_PRICE + SPACING) + RING + face / 2 + Math.max(hit / 2, face / 2 + BADGE));

/** The same under the lowest price: a mark's count is over its face, so a buy stands that much further out. */
export const bubbleFootroom = (face: number, hit = face) => bubbleHeadroom(face, hit) + BADGE;

/** Protect the 44px developer control and, where space allows, its row of event pins. */
export function tradeMarkerInset(top: number, events: number, bottom: number, hit: number) {
  return events ? top + Math.min(68, Math.max(48, bottom - top - hit)) : top;
}

type Pin = Readonly<{ x: number; y: number; hit?: number }>;

/** What the chart draws around the marks. */
export type DrawnPrice = Readonly<{
  /** Px at the top of the price pane that marks keep clear of. */
  topInset?: number;
  /** The drawn face in px, where the touch target around it is larger. */
  faceSize?: number;
  /** Marks in view at most. */
  most?: number;
  /** The bars on screen, in px: candles' high and low. */
  spans?: readonly BarSpan[];
  /** Interactive signal targets stay reachable even when a candle fills the pane. */
  pins?: readonly Pin[];
  /** Event pins on the plot's floor. */
  floorPins?: readonly Pin[];
  /** Words on the plot: the key levels' names at its right edge, and the legend. */
  names?: readonly NameBox[];
  /** The prices the chart writes beside its highest and lowest candle: a mark steps aside for them before it covers one. */
  prices?: readonly NameBox[];
  /** Half a drawn candle's width in px, so a wide candle beside a mark counts as under it. */
  halfBar?: number;
}>;

/** `usd`: the person's known dollars, counted once for the whole layout. */
type Placed = Readonly<{ person: Person; point: BarSpan; usd: number }>;
/** Whose mark it is: the viewer's and the dev's trades never hide in another trader's mark. */
type Kind = "own" | "dev" | "crowd";
/** `candle` is where the mark's own candle stands; `x` where the mark does, moved in at the plot's edges. */
type Column = Readonly<{ candle: number; x: number }>;
type Group = {
  candle: number; x: number; kind: Kind; side: Person["side"]; members: Placed[];
  /** The known dollars of its members, and px its count reaches past its ring to the right. */
  usd: number; count: number;
  /** The candles it may stand at, its own first. */
  columns: readonly Column[];
};
type Spot = Column & Readonly<{ y: number; way: Way }>;
/** Down the plot is 1, up is -1. */
type Way = 1 | -1;

/** Where a mark's dollars stand: right or left of its face, or past it, away from the candle. */
type LabelSide = "right" | "left" | "past";

/**
 * One mark: a face, its count of trades and, for a big total, its dollars. `people` holds one entry per trader and
 * side, the one whose face it wears first.
 */
export type Bubble = Readonly<{
  key: string;
  side: Person["side"];
  people: readonly Person[];
  x: number;
  y: number;
  /** Where its dollars stand; null when the total is small or no free room is left beside it. */
  dollars: Readonly<{ text: string; at: LabelSide; left: number; top: number; width: number }> | null;
}>;

/** Trades, known dollars and trades of unknown size, over any number of traders. */
export function tradeTotals(people: readonly Person[]) {
  let trades = 0, usd = 0, unsized = 0;
  for (const person of people) {
    trades += person.buys + person.sells;
    const total = person.side === "buy" ? person.bought : person.sold;
    if (total !== null) usd += total;
    else for (const trade of person.trades) {
      if (trade.usd === null) unsized++;
      else usd += trade.usd;
    }
  }
  return { trades, usd, unsized };
}

/** Whose face a mark wears: the viewer's or the dev's own, else the trader with the most dollars there, followed or not. */
function leads(a: Leader, b: Leader) {
  return priority(b.person) - priority(a.person) || b.usd - a.usd || b.person.lastMs - a.person.lastMs;
}

type Leader = Readonly<{ person: Person; usd: number }>;
const leader = (person: Person): Leader => ({ person, usd: tradeTotals([person]).usd });

/** The trader a mark counts a trade under: the dev is one trader, whatever the wallet. */
const whose = (person: Person) => isDev(person) ? "@launcher" : traderKey(person);

/** One entry per trader and side, the leading trader first. */
export function mergeTraders(people: readonly Person[]): readonly Person[] {
  // Safari has had `Map.groupBy` only since 17.4.
  const traders = new Map<string, Person[]>();
  for (const person of people) {
    const key = `${whose(person)}:${person.side}`;
    const runs = traders.get(key);
    if (runs) runs.push(person);
    else traders.set(key, [person]);
  }
  return [...traders.values()].map((runs) => leader(mergeRuns(runs))).sort(leads).map(({ person }) => person);
}

/** One trader's runs on one side as a single entry, named by its wallet when any run has one, and followed when every run is. */
function mergeRuns(runs: readonly Person[]): Person {
  if (runs.length === 1) return runs[0]!;
  const total = (side: "bought" | "sold") => runs.map((run) => run[side]).reduce(addUsd, 0);
  const buy = runs[0]!.side === "buy";
  return {
    ...runs.find((run) => run.address !== null) ?? runs[0]!,
    bar: Math.min(...runs.map((run) => run.bar)),
    high: Math.max(...runs.map((run) => run.high)), low: Math.min(...runs.map((run) => run.low)),
    bought: buy ? total("bought") : null, sold: buy ? null : total("sold"),
    buys: runs.reduce((sum, run) => sum + run.buys, 0), sells: runs.reduce((sum, run) => sum + run.sells, 0),
    followed: runs.every((run) => run.followed),
    labels: LABEL_ORDER.filter((label) => runs.some((run) => run.labels.includes(label))),
    firstMs: Math.min(...runs.map((run) => run.firstMs)), lastMs: Math.max(...runs.map((run) => run.lastMs)),
    trades: runs.flatMap((run) => run.trades).sort((a, b) => b.timestampMs - a.timestampMs),
  };
}

const isDev = (person: Person) => person.labels.includes("deployer");
const kindOf = (person: Person): Kind => person.own ? "own" : isDev(person) ? "dev" : "crowd";
const KINDS = ["own", "dev", "crowd"] as const satisfies readonly Kind[];
const SIDES = ["buy", "sell"] as const;

/**
 * Where each mark goes. Trades on one side whose bars stand closer than two faces are one mark, led by the biggest
 * trade there, so faces never touch and scrolling regroups none. Only past `most` marks in view does it matter which
 * are in view: the smallest of those join their nearest neighbour. A buy sits under its candle and a sell over it, clear of the
 * candles, the words on the plot, the signal pins and every other mark; it takes the candle's other side when its own
 * has no room, and joins a neighbour when neither has. No trade is left out while any mark is drawn.
 */
export function layoutBubbles(people: readonly Person[], place: (person: Person) => BarSpan | null, width: number, height: number, size: number, drawn: DrawnPrice = {}): Bubble[] {
  const { faceSize: face = size, topInset = 0, most = MOST_MARKS.wide } = drawn;
  const edge = size / 2 + 4;
  if (size <= 0 || width < 2 * edge || height < topInset + size) return [];
  const placed = people.flatMap((person): Placed[] => {
    const point = place(person);
    return point && [point.x, point.top, point.bottom].every(Number.isFinite) ? [{ ...leader(person), point }] : [];
  });
  const reach = Math.max(2 * face, size);
  const groups = KINDS.map((kind) => SIDES.flatMap((side) =>
    gather(placed.filter(({ person }) => person.side === side && kindOf(person) === kind), kind, side, reach)
      .filter((group) => group.members.some(({ point }) => point.x >= 0 && point.x < width))));
  const [own, dev, crowd] = groups as [Group[], Group[], Group[]];
  foldSmallest(own, Math.floor(most / 2));
  foldSmallest(dev, Math.max(2, Math.min(Math.floor(most / 4), most - own.length)));
  foldSmallest(crowd, Math.max(2, most - own.length - dev.length));
  // Only the mark moves in from the plot's edge; its trades and their candle stay where they are.
  const standing = (group: Group): Group => {
    const right = width - Math.max(edge, face / 2 + RING + group.count);
    const candles = new Set(group.members.map(({ point }) => point.x).filter((x) => Math.abs(x - group.candle) < reach));
    // Zoomed out, candles a few px apart are one place to stand.
    const apart = [group.candle];
    for (const x of [...candles].sort((a, b) => Math.abs(a - group.candle) - Math.abs(b - group.candle))) {
      if (!apart.some((other) => Math.abs(other - x) < COLUMN)) apart.push(x);
    }
    const columns = apart.map((candle) => ({ candle, x: clamp(candle, edge, right) }));
    return { ...group, ...columns[0]!, columns };
  };

  const plot = new Plot(width, height, size, face, drawn);
  // The viewer's and the dev's marks take the place nearest the candle, then the biggest ones.
  for (const group of [own, dev, crowd].flatMap((kind) => kind.toSorted((a, b) => b.usd - a.usd))) plot.add(standing(group), 2 * reach);
  return plot.marks(width);
}

/** Px between two candles that count as different places for a mark. */
const COLUMN = 4;

/** Puts `members` in the group and counts it anew. */
function join(group: Group, members: readonly Placed[]) {
  group.members.push(...members);
  group.usd = group.members.reduce((sum, { usd }) => sum + usd, 0);
  const count = countText(group.members.reduce((sum, { person }) => sum + person.buys + person.sells, 0));
  group.count = count ? BADGE + (count.length - 1) * FIGURE : 0;
}

/** Everyone closer than `reach` to the one at `index`, from a list in order of x: a chart holds hundreds of trades, a mark a few. */
function around(across: readonly Placed[], index: number, reach: number): readonly Placed[] {
  const { x } = across[index]!.point;
  let from = index, to = index + 1;
  while (from > 0 && x - across[from - 1]!.point.x < reach) from--;
  while (to < across.length && across[to]!.point.x - x < reach) to++;
  return across.slice(from, to);
}

/** People on one side as groups at least `reach` px apart: the biggest trade left takes everyone closer than that. */
function gather(people: readonly Placed[], kind: Kind, side: Person["side"], reach: number): Group[] {
  const groups: Group[] = [], taken = new Set<Placed>();
  const across = people.toSorted((a, b) => a.point.x - b.point.x);
  const at = new Map(across.map((placed, index) => [placed, index]));
  for (const first of people.toSorted(leads)) {
    if (taken.has(first)) continue;
    const { x } = first.point, near = around(across, at.get(first)!, reach).filter((placed) => !taken.has(placed));
    for (const placed of near) taken.add(placed);
    const group: Group = { kind, side, candle: x, x, members: [], usd: 0, count: 0, columns: [] };
    join(group, near);
    groups.push(group);
  }
  return groups;
}

/**
 * Joins the smallest group to its nearest neighbour on the same side until at most `most` are left. The mark stands
 * at a candle of the trader whose face it wears, also when that trader came with the smaller group.
 */
function foldSmallest(groups: Group[], most: number) {
  const ranked = groups.sort((a, b) => b.usd - a.usd), hosts = new Set<Group>();
  while (ranked.length > most) {
    const index = ranked.findLastIndex((group) => ranked.some((other) => other !== group && other.side === group.side));
    if (index < 0) break;
    const [small] = ranked.splice(index, 1);
    const host = nearest(ranked.filter((other) => other.side === small!.side), small!.x)!;
    join(host, small!.members);
    hosts.delete(small!);
    hosts.add(host);
  }
  for (const host of hosts) {
    const [face] = mergeTraders(host.members.map(({ person }) => person));
    const [first] = host.members.filter(({ person }) => whose(person) === whose(face!)).sort(leads);
    host.candle = host.x = first!.point.x;
  }
}

const nearest = <T extends Readonly<{ x: number }>>(marks: readonly T[], x: number): T | undefined =>
  marks.reduce<T | undefined>((best, mark) => !best || Math.abs(mark.x - x) < Math.abs(best.x - x) ? mark : best, undefined);

const boxesTouch = (a: NameBox, b: NameBox) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const pinBox = ({ x, y, hit = DEV_PIN }: Pin): NameBox => ({ left: x - hit / 2, right: x + hit / 2, top: y - hit / 2, bottom: y + hit / 2 });

/** The price pane as the marks fill it. */
class Plot {
  readonly #width: number;
  readonly #height: number;
  readonly #face: number;
  readonly #placed: (Group & Spot)[] = [];
  readonly #pins: readonly NameBox[];
  /** What a trade may cover when it has no other place: words, and the event pins' row. */
  readonly #soft: readonly NameBox[];
  readonly #prices: readonly NameBox[];
  readonly #spans: readonly BarSpan[];
  readonly #halfBar: number;
  readonly #top: number;
  /** Px from a mark's centre to the end of its space: sideways and down, then up, past its count. */
  readonly #half: number;
  readonly #up: number;

  constructor(width: number, height: number, size: number, face: number, { topInset = 0, spans = [], pins = [], floorPins = [], names = [], prices = [], halfBar = 0 }: DrawnPrice) {
    this.#width = width;
    this.#height = height;
    this.#face = face;
    this.#top = topInset;
    this.#spans = spans;
    this.#halfBar = halfBar;
    this.#pins = pins.map(pinBox);
    this.#soft = [...names, ...floorPins.map(pinBox)];
    this.#half = Math.max(size / 2, face / 2 + RING);
    this.#up = Math.max(size / 2, face / 2 + RING + BADGE);
    this.#prices = prices;
  }

  /** Places a group, or adds its trades to a mark that stands nearby when the plot has no room for one more. */
  add(group: Group, near: number) {
    const spot = this.#beside(group, [...this.#figures(group), ...this.#soft]) ?? this.#aside(group) ?? this.#beside(group);
    if (spot) { this.#placed.push({ ...group, ...spot }); return; }
    const alike = this.#placed.filter((mark) => mark.kind === group.kind && mark.side === group.side);
    const neighbour = nearest(alike.filter((mark) => Math.abs(mark.x - group.x) <= near), group.x);
    // A candle that fills the plot leaves no place beside it: the trade matters more than the px of candle under it.
    const over = neighbour ? null : this.#anywhere(group);
    if (over) { this.#placed.push({ ...group, ...over }); return; }
    const host = neighbour ?? nearest(alike, group.x) ?? nearest(this.#placed.filter((mark) => mark.side === group.side), group.x) ?? nearest(this.#placed, group.x);
    if (host) { join(host, group.members); return; }
    // The only mark on the plot, and a price in its one place: the trade shows.
    const last = this.#beside(group, []) ?? this.#anywhere(group, []);
    if (last) this.#placed.push({ ...group, ...last });
  }

  marks(width: number): Bubble[] {
    const boxes = this.#placed.map((mark) => this.#drawn(mark));
    const dollars = new Map<Group, Bubble["dollars"]>();
    for (const mark of this.#placed.toSorted((a, b) => b.usd - a.usd)) {
      const { usd } = mark;
      if (usd < DOLLARS_FROM) break;
      const text = tradeUsd(usd);
      const box = this.#labelSpot(mark, labelWidth(text), width, boxes);
      if (!box) continue;
      boxes.push(box);
      dollars.set(mark, { text, at: box.at, left: box.left, top: box.top, width: box.right - box.left });
    }
    // Left to right, the order the Tab key walks them.
    return this.#placed.toSorted((a, b) => a.x - b.x).map((mark) => ({
      key: `${mark.kind}:${mark.side}:${Math.min(...mark.members.map(({ person }) => person.bar))}`,
      side: mark.side, people: mergeTraders(mark.members.map(({ person }) => person)), x: mark.x, y: mark.y, dollars: dollars.get(mark) ?? null,
    }));
  }

  /** The prices as this mark meets them: its drawn face and count keep clear, its touch target may reach over. */
  #figures({ count }: Group): NameBox[] {
    const side = this.#half - this.#face / 2 - RING, over = this.#up - this.#face / 2 - RING - BADGE;
    return this.#prices.map((box) => ({ left: box.left + Math.max(0, side - count), right: box.right - side, top: box.top + side, bottom: box.bottom - over }));
  }

  /** The space a mark holds at `y`: its touch target, ring and count. */
  #box(group: Group, y: number): NameBox {
    const { x } = group;
    return { left: x - this.#half, right: x + Math.max(this.#half, this.#face / 2 + RING + group.count), top: y - this.#up, bottom: y + this.#half };
  }

  /** What is drawn of a mark, for the words beside it. */
  #drawn(mark: Group & Spot): NameBox {
    const { x, y } = mark, half = this.#face / 2 + RING;
    return { left: x - half, right: x + half + mark.count, top: y - half - BADGE, bottom: y + half };
  }

  /** Next to its candle, clear of the marks and of `words`: on its own side, there or at another candle its trades stand on, then on the other side. */
  #beside(group: Group, words = this.#figures(group)): Spot | null {
    const home: Way = group.side === "buy" ? 1 : -1;
    const blocked = [...this.#pins, ...words, ...this.#placed.map((mark) => this.#box(mark, mark.y))];
    for (const [way, columns] of [[home, group.columns], [-home as Way, group.columns.slice(0, 1)]] as const) for (const column of columns) {
      const y = this.#slide({ ...group, ...column }, way, blocked);
      if (y !== null) return { ...column, y, way };
    }
    return null;
  }

  /** Beside the words that leave no place past them, the nearest first: a mark covers one only when that is full too. */
  #aside(group: Group): Spot | null {
    const words = [...this.#figures(group), ...this.#soft], past = Math.max(this.#half, this.#face / 2 + RING + group.count);
    const columns = group.columns.flatMap(({ candle, x }) => words.filter((box) => x + past > box.left && x - this.#half < box.right)
      .flatMap((box) => [box.left - past - SPACING, box.right + this.#half + SPACING])
      .filter((at) => at >= this.#half && at <= this.#width - past && Math.abs(at - x) <= SIDESTEP).map((at) => ({ candle, x: at, step: Math.abs(at - x) })));
    if (!columns.length) return null;
    return this.#beside({ ...group, columns: columns.sort((a, b) => a.step - b.step).map(({ candle, x }) => ({ candle, x })) }, words);
  }

  /** Out from the candle until nothing is in the way; null when that leaves the plot or strays from the candle. */
  #slide(group: Group, way: Way, blocked: readonly NameBox[]): number | null {
    const { x } = group, half = this.#face / 2 + RING;
    const own = group.members.map(({ point }) => point);
    const under = [...drawnUnder(own, group.candle, half, this.#halfBar), ...drawnUnder([...own, ...this.#spans], x, half, this.#halfBar, group.count)];
    const clear = this.#face * GAP + half;
    const highest = this.#top + this.#half, lowest = this.#height - this.#half;
    const start = way > 0 ? Math.max(highest, ...under.map(({ bottom }) => bottom + clear)) : Math.min(lowest, ...under.map(({ top }) => top - clear));
    let y = start;
    for (const box of blocked.toSorted((a, b) => way > 0 ? a.top - b.top : b.bottom - a.bottom)) {
      if (boxesTouch(this.#box(group, y), box)) y = way > 0 ? box.bottom + this.#up + SPACING : box.top - this.#half - SPACING;
    }
    // Two more marks may stand between this one and its candle: the viewer's and the dev's.
    const strayed = Math.abs(y - start) > 2 * (this.#half + this.#up + SPACING) + LABEL.height;
    return y >= highest && y <= lowest && !strayed ? y : null;
  }

  /** A free place far from the candle, clear of the others where one is left, else over them. */
  #anywhere(group: Group, figures = this.#figures(group)): Spot | null {
    const way: Way = group.side === "buy" ? 1 : -1;
    const taken = [...this.#pins, ...figures, ...this.#placed.map((mark) => this.#box(mark, mark.y))];
    const highest = this.#top + this.#half, lowest = this.#height - this.#half;
    const places = [highest, lowest, ...taken.flatMap((box) => [box.bottom + this.#up + SPACING, box.top - this.#half - SPACING])]
      .filter((y) => y >= highest && y <= lowest && !taken.some((box) => boxesTouch(this.#box(group, y), box)));
    const candles = this.#candles();
    const clear = places.filter((y) => !candles.some((box) => boxesTouch(this.#drawn({ ...group, y, way }), box)));
    const free = clear.length ? clear : places;
    if (!free.length) return null;
    return { candle: group.candle, x: group.x, y: way > 0 ? Math.max(...free) : Math.min(...free), way };
  }

  /** The candles on screen, a px of air around each. */
  #candles(): NameBox[] {
    return this.#spans.map((span) => ({ left: span.x - this.#halfBar - 1, right: span.x + this.#halfBar + 1, top: span.top - 1, bottom: span.bottom + 1 }));
  }

  /** Room for a mark's dollars: right of it, left of it, then past it, away from the candle. */
  #labelSpot(placed: Group & Spot, text: number, width: number, taken: readonly NameBox[]): NameBox & { at: LabelSide } | null {
    const { x, y, way } = placed, mark = this.#drawn(placed);
    const middle = y - LABEL.height / 2, outside = way > 0 ? mark.bottom + LABEL.gap : mark.top - LABEL.gap - LABEL.height;
    const spots = [["right", mark.right + LABEL.gap, middle], ["left", mark.left - LABEL.gap - text, middle], ["past", x - text / 2, outside]] as const;
    const blocked = [...taken, ...this.#pins, ...this.#soft, ...this.#prices, ...this.#candles()];
    return spots.map(([at, left, top]) => ({ at, left, right: left + text, top, bottom: top + LABEL.height }))
      .find((box) => box.left >= 2 && box.right <= width - 2 && box.top >= this.#top && box.bottom <= this.#height - 2
        && !blocked.some((other) => boxesTouch(box, other))) ?? null;
  }
}

/** The highest and the lowest price the chart library writes, as px of text. */
export type EdgePriceWidths = Readonly<{ high: number; low: number }>;

/**
 * Where the chart library writes the highest and the lowest price of `seen`, its bars in view, which marks keep clear of.
 * It leaves one out while the current price's tag stands beside it; its place stays kept, so no mark moves as the price
 * comes and goes.
 */
export function edgePriceBoxes(seen: readonly BarSpan[], width: number, text: EdgePriceWidths): NameBox[] {
  if (!seen.length) return [];
  const box = (x: number, top: number, wide: number): NameBox => {
    const reach = EDGE_PRICE_START + wide, left = x > width / 2 ? x - reach : x;
    return { left, right: left + reach, top, bottom: top + EDGE_PRICE };
  };
  const high = seen.reduce((best, span) => span.top < best.top ? span : best);
  const low = seen.reduce((best, span) => span.bottom > best.bottom ? span : best);
  return [box(high.x, high.top - EDGE_PRICE, text.high), box(low.x, low.bottom, text.low)];
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The candles within `reach` px either side of `x` and `past` px more to the right, counting each body (`halfBar` px either side of the bar). */
function drawnUnder(spans: readonly BarSpan[], x: number, reach: number, halfBar: number, past = 0): BarSpan[] {
  const from = x - reach - halfBar, to = x + reach + past + halfBar;
  return spans.filter((span) => span.x >= from && span.x <= to);
}

/** Who a wallet is on the chart: its Blast profile, or an anonymous circle and short address. */
export function personIdentity(address: string | null, profile: TraderProfile | null | undefined) {
  return profile
    ? { anonymous: false as const, name: `@${profile.callsign}`, callsign: profile.callsign, avatarUrl: profile.avatarUrl }
    : { anonymous: true as const, name: shortAddress(address ?? ""), callsign: null, avatarUrl: null };
}

/**
 * A press from a real mouse, which follows the bubble's link. Touch and keyboard open its card instead,
 * and so do screen readers, which press as a 1 x 1 mouse with no pressure.
 */
export function mousePress(press: Readonly<{ pointerType: string; width: number; height: number; pressure: number; buttons: number }>): boolean {
  return press.pointerType === "mouse" && !(press.width <= 1 && press.height <= 1 && press.pressure === 0 && press.buttons === 0);
}

/** One answer of the trade list's lookup, and when it came. */
export type NameAnswer = Readonly<{ data: unknown; dataUpdatedAt: number }>;

/** A profile the lookup returned for a wallet, true from `sinceMs` (the earliest trade it was asked about) on. `readMs`: when the server last said so. */
export type SeenProfile = Readonly<{ profile: TraderProfile; sinceMs: number; readMs: number }>;

/**
 * Folds trader-profile answers (keyed `address:timestampMs`) into what is known per
 * wallet. A profile counts from the earliest trade time it was returned for, so an
 * older trade is never credited to a profile linked after it. A later answer of nobody for a
 * time the profile covered says the trader took their name back: it is forgotten. `answers`
 * come oldest first. Returns `seen` itself when nothing changed.
 */
export function rememberProfiles(seen: ReadonlyMap<string, SeenProfile>, answers: readonly NameAnswer[]): ReadonlyMap<string, SeenProfile> {
  const next = new Map(seen);
  for (const { address, ...said } of answers.flatMap(namedTimes)) {
    const { profile, sinceMs, readMs } = said;
    if (profile) next.set(address, mergeProfile(next.get(address), { profile, sinceMs, readMs }));
    else if (profileAt(next, address, sinceMs)) next.delete(address);
  }
  // An answer still cached can name a trader a later one forgets, so compare where it ended.
  return next.size === seen.size && [...next].every(([address, known]) => seen.get(address) === known) ? seen : next;
}

/** Who the naming rule said made each trade it was asked about (`address:timestampMs`), or nobody. */
export type TradeNames = ReadonlyMap<string, Readonly<{ profile: TraderProfile | null; readMs: number }>>;
export const tradeNameKey = (address: string, timestampMs: number) => `${address.toLowerCase()}:${timestampMs}`;

/**
 * Folds the same answers into what is known per trade: a name says nothing about another trade, since a wallet can be
 * unlinked and linked again between two. An answer of nobody takes the name off the wallet's earlier trades too, and one
 * that gives a name confirms it at the later trades that have it: a link or a sharing since then would have a later start.
 * `answers` come oldest first. Returns `names` itself when nothing changed.
 */
export function rememberNames(names: TradeNames, answers: readonly NameAnswer[]): TradeNames {
  const next = new Map(names);
  for (const { address, sinceMs, profile, readMs } of answers.flatMap(namedTimes)) {
    const key = tradeNameKey(address, sinceMs), known = next.get(key);
    if (profile) confirmLater(next, address, sinceMs, profile, readMs);
    else takeBack(next, address, sinceMs);
    next.set(key, known && sameProfile(known.profile, profile) && (!profile || known.readMs === readMs) ? known : { profile, readMs });
  }
  return next.size === names.size && [...next].every(([key, name]) => names.get(key) === name) ? names : next;
}

const sameProfile = (one: TraderProfile | null, other: TraderProfile | null) =>
  one?.callsign === other?.callsign && one?.avatarUrl === other?.avatarUrl && one?.sharesPortfolio === other?.sharesPortfolio;

function takeBack(names: Map<string, Readonly<{ profile: TraderProfile | null; readMs: number }>>, address: string, untilMs: number) {
  for (const [key, { profile, readMs }] of names) if (profile && key.startsWith(`${address}:`) && Number(key.slice(address.length + 1)) <= untilMs) names.set(key, { profile: null, readMs });
}

function confirmLater(names: Map<string, Readonly<{ profile: TraderProfile | null; readMs: number }>>, address: string, sinceMs: number, said: TraderProfile, readMs: number) {
  for (const [key, { profile, readMs: before }] of names) {
    if (before >= readMs || profile?.callsign !== said.callsign || !key.startsWith(`${address}:`) || Number(key.slice(address.length + 1)) <= sinceMs) continue;
    names.set(key, { profile: said, readMs });
  }
}

/** One answer's wallets, each with the time asked about and who the naming rule says it was then. */
function namedTimes({ data: answer, dataUpdatedAt: readMs }: NameAnswer) {
  const parsed = traderProfilesSchema.safeParse(answer && typeof answer === "object" && "profiles" in answer ? answer.profiles : answer);
  return Object.entries(parsed.data ?? {}).flatMap(([key, profile]) => {
    const split = key.lastIndexOf(":");
    const sinceMs = Number(key.slice(split + 1));
    return split < 0 || !Number.isSafeInteger(sinceMs) ? [] : [{ address: key.slice(0, split).toLowerCase(), sinceMs, profile, readMs }];
  });
}

/**
 * One wallet after a new answer: `known` itself when it adds nothing. A new callsign replaces the old one from its own time.
 * An answer about a later trade says nothing of the earlier ones, since a wallet can be unlinked and linked again in between:
 * it renews no name that began before it, and takes its place once that name is too old to stand.
 */
function mergeProfile(known: SeenProfile | undefined, said: SeenProfile): SeenProfile {
  if (!known || known.profile.callsign !== said.profile.callsign) return said;
  const { sinceMs, readMs } = said.sinceMs <= known.sinceMs || said.readMs - known.readMs >= SURE_MS ? said : known;
  if (known.sinceMs === sinceMs && known.readMs === readMs && sameProfile(known.profile, said.profile)) return known;
  return { profile: said.profile, sinceMs, readMs };
}

/**
 * The names to ask for again, of those `held` that show: once the oldest is due, the others that will be soon go in the
 * same read. A name nobody confirms leaves the chart (`useSure`).
 */
export function dueAgain(held: readonly Readonly<{ ask: TraderProfileRequest; readMs: number }>[], nowMs: number): TraderProfileRequest[] {
  if (!held.some(({ readMs }) => nowMs - readMs >= NAME_MS)) return [];
  return held.filter(({ readMs }) => nowMs - readMs >= NAME_MS / 2).slice(0, TRADER_PROFILES_LIMIT).map(({ ask }) => ask);
}

/** Cached profiles must cover every trade on the candle. Public history can explicitly withhold a name. */
export function bubbleProfile(person: Person, seen: ReadonlyMap<string, SeenProfile>, own: TraderProfile | null): TraderProfile | null {
  if (person.address === null) return person.profile;
  const first = person.trades.at(-1);
  if (!first || person.trades.some(trade => trade.anonymous)) return null;
  if (person.own) return own;
  return profileAt(seen, person.address, first.timestampMs);
}

/**
 * Who to ask a name for, given the people whose faces show: each wallet once, at its earliest trade there, which a name
 * must cover. Not the viewer, nor a trade the page already keeps anonymous, nor a wallet named for that time.
 */
export function unnamedFaces(faces: readonly Person[], seen: ReadonlyMap<string, SeenProfile>): readonly { address: string; timestampMs: number }[] {
  const asks = new Map<string, number>();
  for (const { address, own, trades } of faces) {
    const first = trades.at(-1);
    if (address === null || own || !first || trades.some((trade) => trade.anonymous) || profileAt(seen, address, first.timestampMs)) continue;
    asks.set(address, Math.min(asks.get(address) ?? Infinity, first.timestampMs));
  }
  return [...asks].map(([address, timestampMs]) => ({ address, timestampMs }));
}

/** The names these people wear, each wallet once, with the question that gave it: the same one renews it for all the wallet's trades. */
export function namedFaces(faces: readonly Person[], seen: ReadonlyMap<string, SeenProfile>): Parameters<typeof dueAgain>[0] {
  const held = new Map<string, Parameters<typeof dueAgain>[0][number]>();
  for (const face of faces) {
    const known = face.address === null || face.own ? undefined : seen.get(face.address.toLowerCase());
    if (known && bubbleProfile(face, seen, null)) held.set(face.address!, { ask: { address: face.address!, timestampMs: known.sinceMs }, readMs: known.readMs });
  }
  return [...held.values()];
}

/**
 * The rows an open list keeps in place, after the chart's `people` changed: `rows` itself, until a trade's name was taken
 * back, or the viewer is known to follow its trader, or no longer does. A row that came with a name in place of a wallet
 * changes with any of its trades that went: nothing says any more that the name stands for that one. Then every row gives
 * way to the ones the chart draws for its trades now, so no trade is in two of them.
 */
export function currentRows(rows: readonly Person[], people: readonly Person[]): readonly Person[] {
  const now = rows.map(row => {
    const ids = new Set(row.trades.map(({ id }) => id));
    return people.filter(({ trades }) => trades.some(({ id }) => ids.has(id)));
  });
  const lost = rows.some((row, index) => (row.address === null && misses(row, now[index]!)) || now[index]!.some(person => traderKey(person) !== traderKey(row) || person.followed !== row.followed || (hidesName(person) && !hidesName(row))));
  return lost ? [...new Set(rows.flatMap((row, index) => now[index]!.length ? now[index]! : row.address === null ? [] : [row]))] : rows;
}

/** Whether a trade of `row` is in none of `people`. */
function misses(row: Person, people: readonly Person[]): boolean {
  const ids = new Set(people.flatMap(({ trades }) => trades.map(({ id }) => id)));
  return row.trades.some(({ id }) => !ids.has(id));
}

const hidesName = ({ trades }: Person) => trades.some(({ anonymous }) => anonymous);

/** The profile to show for a wallet's trade at `timestampMs`, if one is known for that time. */
export function profileAt(seen: ReadonlyMap<string, SeenProfile>, address: string, timestampMs: number): TraderProfile | null {
  const known = seen.get(address.toLowerCase());
  return known && timestampMs >= known.sinceMs ? known.profile : null;
}
