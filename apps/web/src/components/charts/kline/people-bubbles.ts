import { dollarsText, servedUsd, shortAddress } from "@blast/core/lib/format.ts";
import { isActivityTrade, type ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { traderProfilesSchema, type TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { tradeWalletLabels, WALLET_LABELS, type WalletLabel } from "#web/components/launchpad/activity/wallet-labels.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { HOME_CHART_TRADES_MAX, type HomeChartTrade } from "@blast/core/web/contracts/coin-market.ts";
import type { Bar } from "./kline-model.ts";
import { pastNames, type MarkSpace, type NameBox } from "./trader-marks.ts";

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
  /** The person the viewer follows, when that is who traded. */
  followed: TraderProfile | null;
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
 * dollars for covered events, including unknown dollars. Preserve live labels. */
export function includeCreatorTrades(activity: readonly PersonTrade[], history: readonly HomeChartTrade[] | undefined, launcher: string | null, retained: readonly PersonTrade[] = []): readonly PersonTrade[] {
  if (!launcher) return activity;
  const merged = new Map([...retained, ...activity].map(trade => [trade.id, trade]));
  for (const trade of history ?? []) {
    const id = trade.entry_id.slice(2);
    const { actor } = trade;
    if (actor.type === "address" && actor.address !== launcher) continue;
    const live = merged.get(id);
    if (live && !live.labels.includes("deployer")) continue;
    const identity = actor.type === "account"
      ? { address: null, profile: { callsign: actor.callsign, avatarUrl: actor.avatar_url } }
      : { address: actor.address, anonymous: true as const };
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
/** Bubbles drawn at most, newest visible first; the viewer's own always stay. */
export const MAX_PEOPLE = 200;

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
export function barPeople(trades: readonly PersonTrade[], bars: readonly Bar[], own: ReadonlySet<string>, callsign?: string, interval?: CandleInterval, followed: (trade: PersonTrade) => TraderProfile | null = () => null): Person[] {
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
  if (person.own) return 3;
  if (person.labels.includes("deployer")) return 2;
  return Number(person.followed !== null);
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
type Placed = Readonly<{ person: Person; point: BarSpan }>;
export type Bubble =
  | Readonly<{ kind: "person"; key: string; person: Person; x: number; y: number }>
  | Readonly<{ kind: "more"; key: string; people: readonly Person[]; x: number; y: number }>;

/** Bubbles one column holds before the rest fold into "+N". */
export const STACK_LIMIT = 3;
/** Empty space between a bubble's edge and the candle it belongs to, in bubbles: a quarter, so a marker sits right beside its candle. */
export const GAP = .25;
/** Px of the ring drawn around each bubble. */
export const RING = 2;
/** Empty px between two bubbles' rings, side by side or stacked. With the ring, the 6 px a count hangs off its face. */
const SPACING = 4;
/** Px from one bubble's centre to the next one's: the bubble, both rings and the space between them, so no two ever touch. */
export const bubblePitch = (size: number) => size + 2 * RING + SPACING;
/** Px wide a "+N" bubble and its count are (no ring): `size` for "+9", wider for "+99", so the layout knows where the next column may start. */
export const moreWidth = (count: number, size: number) => Math.max(size, Math.ceil(8 + 7.5 * `+${Math.min(count, 99)}`.length));
/** Px from a bubble's centre to the price it floats over: the gap, the ring and half the bubble. */
const clearance = (size: number) => size * GAP + RING + size / 2;
/** Px above the highest price the chart keeps free, so one bubble and its gap fit over the top bar. */
export const bubbleHeadroom = (size: number) => Math.ceil(clearance(size) + size / 2) + 4;

/** Protect the 44px developer control and, where space allows, its row of event pins. */
export function tradeMarkerInset(top: number, events: number, bottom: number, hit: number) {
  return events ? top + Math.min(68, Math.max(48, bottom - top - hit)) : top;
}

/** What the chart draws under the bubbles: candles, each bar's high to low. */
type Pin = Readonly<{ x: number; y: number; hit?: number }>;

export type DrawnPrice = Readonly<{
  /** Px at the top of the price pane that bubbles keep clear of. */
  topInset?: number;
  stackLimit?: number;
  /** Keep the visual gap independent of an enlarged touch target. */
  faceSize?: number;
  /** The bars on screen, in px: candles' high and low. */
  spans?: readonly BarSpan[];
  /** Interactive signal targets stay reachable even when a candle fills the pane. */
  pins?: readonly Pin[];
  /** Event pins on the plot's floor: a stack under its candle ends over them. */
  floorPins?: readonly Pin[];
  /** The key levels' names at the plot's right edge: a stack slides past one it would cover. */
  names?: readonly NameBox[];
  /** Half a drawn candle's width in px, so a wide candle beside a column counts as under it. */
  halfBar?: number;
}>;

/**
 * Where each bubble goes. Bubbles `size` px wide share a column when their bars are
 * closer than one `bubblePitch` (zoomed out), and no two bubbles, rings included,
 * overlap: columns keep a pitch apart, a column moves just clear of a wide "+N" before it
 * while it stays over its own traders and otherwise joins that column, and a column
 * stacks one pitch per bubble (overflow folds into one group on a short plot). Each column sits over its own traders. A column shows up to `STACK_LIMIT` people, the
 * viewer’s own first, then the dev, then people they follow, then the newest, and folds the
 * rest into one "+N". Buys and sells take separate columns: a sell column floats `GAP`
 * bubbles over the highest price drawn under it, its own bars' and any of `drawn.spans`
 * within reach, and stacks up; a buy column sits the same gap under the lowest price and
 * stacks down. Either takes the other side when the plot leaves no room. Nothing goes
 * above `drawn.topInset` px.
 */
export function layoutBubbles(people: readonly Person[], place: (person: Person) => BarSpan | null, width: number, height: number, size: number, drawn: DrawnPrice = {}): Bubble[] {
  if (width <= 0 || height <= 0 || size <= 0) return [];
  const visible: Placed[] = [];
  for (const person of people) {
    const point = place(person);
    if (point && [point.x, point.top, point.bottom].every(Number.isFinite) && point.x >= 0 && point.x < width) visible.push({ person, point });
  }
  // People arrive own first, then newest: keep the viewer's own and the newest visible ones.
  const ownCount = visible.filter((placed) => placed.person.own).length;
  const kept = visible.slice(0, Math.max(ownCount, MAX_PEOPLE));
  // Reserve the widest possible group and its focus ring before resolving collisions.
  // Only marker placement moves inward; its timestamp and actual candle stay unchanged.
  const left = size / 2 + 4;
  const right = width - moreWidth(kept.length, size) + size / 2 - 4;
  if (right < left) return [];
  const anchored = kept.map(entry => ({ ...entry, point: { ...entry.point, x: clamp(entry.point.x, left, right) } }));
  const clear = arrangeSides(anchored, height, size, drawn);
  if (!drawn.names?.length) return clear;
  // Keeping off the names never costs a trade its bubble, nor puts a bubble on another one or on an event pin.
  const given = faults(clear, kept.length, size, drawn.floorPins);
  if (!given) return clear;
  const plain = arrangeSides(anchored, height, size, { ...drawn, names: [] });
  return given > faults(plain, kept.length, size, drawn.floorPins) ? plain : clear;
}

/** What a layout gave up: trades left without a bubble, each worse than any number of bubbles that touch another one or an event pin on the floor. */
function faults(bubbles: readonly Bubble[], trades: number, size: number, floorPins: readonly Pin[] = []): number {
  const half = size / 2 + RING;
  const boxes = bubbles.map((bubble) => ({ left: bubble.x - half, right: rightEdge([bubble], size) + RING, top: bubble.y - half, bottom: bubble.y + half }));
  const pins = floorPins.map(({ x, y, hit = DEV_PIN }) => ({ left: x - hit / 2, right: x + hit / 2, top: y - hit / 2, bottom: y + hit / 2 }));
  const touching = boxes.reduce((count, one, index) => count + [...boxes.slice(index + 1), ...pins]
    .filter((other) => one.left < other.right && other.left < one.right && one.top < other.bottom && other.top < one.bottom).length, 0);
  return (trades - bubbles.flatMap(peopleIn).length) * 1_000 + Math.min(touching, 999);
}

/** Buys sit under their candle and sells over it, so each side lays out its own columns. */
function arrangeSides(anchored: readonly Placed[], height: number, size: number, drawn: DrawnPrice): Bubble[] {
  const lay = (side: Person["side"], price: DrawnPrice) => placeColumns(
    columnsOf(anchored.filter((entry) => entry.person.side === side), bubblePitch(size)), size,
    (column, least) => {
      const stack = stackColumn(column, height, size, least, price, side);
      // A trade matters more than the floor pins' own row.
      return stack.length || !price.floorPins?.length ? stack : stackColumn(column, height, size, least, { ...price, floorPins: [] }, side);
    },
  );
  // A side without room crosses over, so the sells keep clear of the placed buys.
  const buys = lay("buy", drawn);
  const sells = lay("sell", { ...drawn, pins: [...drawn.pins ?? [], ...buys.flatMap((bubble) => bubblePins(bubble, size))] });
  const drawnPeople = new Set(sells.flatMap(peopleIn));
  const stranded = anchored.filter(({ person }) => person.side === "sell" && !drawnPeople.has(person));
  return [...sells, ...withOverflow(buys, stranded, sells, size)];
}

const peopleIn = (bubble: Bubble) => bubble.kind === "more" ? bubble.people : [bubble.person];

/** Buys with the sells they left no spot for: each joins the nearest buys' "+N" within two bubbles, so no trade goes missing. */
function withOverflow(buys: readonly Bubble[], stranded: readonly Placed[], sells: readonly Bubble[], size: number): readonly Bubble[] {
  const pitch = bubblePitch(size), joining = new Map<Bubble, Person[]>();
  // A longer number makes a wider "+N": it may not reach the bubble on its right.
  const hasRoom = (host: Bubble) => {
    const grown = moreWidth(peopleIn(host).length + (joining.get(host)?.length ?? 0) + 1, size) - size;
    return ![...buys, ...sells].some((other) => other.x > host.x && other.x - host.x < pitch + grown && Math.abs(other.y - host.y) < pitch);
  };
  for (const { person, point } of stranded) {
    const away = (bubble: Bubble) => Math.abs(bubble.x - point.x);
    const near = buys.filter((bubble) => away(bubble) <= 2 * pitch), roomy = near.filter(hasRoom);
    // In a column, its "+N" comes last, and so does the bubble to turn into one.
    const host = (roomy.length ? roomy : near).reduce<Bubble | null>((best, bubble) => !best || away(bubble) <= away(best) ? bubble : best, null);
    if (host) joining.set(host, [...joining.get(host) ?? [], person]);
  }
  return buys.map((bubble) => {
    const joined = joining.get(bubble);
    if (!joined) return bubble;
    const people = [...peopleIn(bubble), ...joined];
    return { kind: "more", key: bubble.kind === "more" ? bubble.key : `more:buy:${people[0]!.bar}`, people, x: bubble.x, y: bubble.y };
  });
}

/** The space a placed bubble takes, ring included, as marks to keep clear of: a wide "+N" is marked at both ends. */
function bubblePins(bubble: Bubble, size: number): Pin[] {
  const extra = bubble.kind === "more" ? moreWidth(bubble.people.length, size) - size : 0;
  return (extra ? [0, extra] : [0]).map((dx) => ({ x: bubble.x + dx, y: bubble.y, hit: size + 2 * RING }));
}

/** People in columns at least one pitch apart: a new one starts once a person sits a pitch past the last one's start. */
function columnsOf(people: readonly Placed[], pitch: number): Placed[][] {
  const columns: Placed[][] = [];
  for (const placed of [...people].sort((a, b) => a.point.x - b.point.x)) {
    const last = columns.at(-1);
    if (last && placed.point.x - last[0]!.point.x < pitch) last.push(placed);
    else columns.push([placed]);
  }
  return columns;
}

type PlacedColumn = Readonly<{ people: readonly Placed[]; bubbles: readonly Bubble[]; least: number }>;

/**
 * The columns' bubbles, left to right. A column moves right just clear of the one before (a wide "+N"
 * reaches past a pitch) while it still sits over its own traders; past them it joins that column, its
 * people folding into the "+N", so nothing drifts off its bars.
 */
function placeColumns(columns: readonly (readonly Placed[])[], size: number, stack: (people: readonly Placed[], least: number) => Bubble[]): Bubble[] {
  const placed: PlacedColumn[] = [];
  for (const people of columns) {
    const previous = placed.at(-1);
    const least = previous ? rightEdge(previous.bubbles, size) + 2 * RING + SPACING + size / 2 : -Infinity;
    if (previous && least > people.at(-1)!.point.x) {
      const joined = [...previous.people, ...people], bubbles = stack(joined, previous.least);
      // Where the wider column has no spot, the one already drawn stays.
      if (bubbles.length || !previous.bubbles.length) placed[placed.length - 1] = { people: joined, bubbles, least: previous.least };
    } else placed.push({ people, bubbles: stack(people, least), least });
  }
  return placed.flatMap((column) => column.bubbles);
}

/** Px of a column's right edge, rings aside: its widest bubble, a "+N" counted at its full width. */
const rightEdge = (stack: readonly Bubble[], size: number) =>
  Math.max(...stack.map((bubble) => bubble.x - size / 2 + (bubble.kind === "more" ? moreWidth(bubble.people.length, size) : size)));

function signalSpace(pins: readonly Pin[], x: number, size: number, count: number) {
  const left = x - size / 2 - RING;
  const right = left + (count > 1 ? moreWidth(count, size) : size) + 2 * RING;
  const bands = pins.map(pin => ({ ...pin, r: (pin.hit ?? 28) / 2 }))
    .filter(pin => pin.x + pin.r > left && pin.x - pin.r < right);
  const gap = size / 2 + RING + SPACING;
  const edges = bands.map(p => ({ above: p.y - p.r - gap, below: p.y + p.r + gap })).sort((a, b) => a.above - b.above);
  return {
    above: Math.min(...edges.map(p => p.above)),
    below: Math.max(...edges.map(p => p.below)),
    firstFree(top: number, bottom: number, stack: number) {
      let start = top;
      for (const edge of edges) {
        if (start + stack <= edge.above) break;
        start = Math.max(start, edge.below);
      }
      if (start + stack <= bottom) return start;
      return null;
    },
  };
}

/**
 * One column's bubbles: the ranked people that fit, then a "+N" for the rest. Where the
 * whole stack has no room over or under the price, more of it folds into the "+N" until
 * it fits with its gap; the viewer’s own bubbles have priority when the column fits.
 */
function stackColumn(placed: readonly Placed[], height: number, size: number, least: number, { topInset = 0, stackLimit = STACK_LIMIT, faceSize = size, spans = [], pins = [], floorPins = [], names = [], halfBar = 0 }: DrawnPrice, side: Person["side"]): Bubble[] {
  const ranked = [...placed].sort((a, b) => priority(b.person) - priority(a.person) || b.person.labels.length - a.person.labels.length || b.person.lastMs - a.person.lastMs);
  const own = ranked.filter((entry) => entry.person.own).length;
  const roomFor = (limit: number) => Math.max(own, ranked.length > limit ? limit - 1 : limit);
  // Centred on the people a full stack shows, but no further left than `least`, where it clears the column before.
  const centred = ranked.slice(0, Math.max(1, roomFor(stackLimit)));
  const x = Math.max(centred.reduce((sum, entry) => sum + entry.point.x, 0) / centred.length, least);
  // Every price the bubbles could cover: the column's own bars, and whatever is drawn under the bubble or its ring.
  const under = [...placed.map((entry) => entry.point), ...drawnUnder(spans, x, size / 2 + RING, halfBar)];
  const ceiling = Math.min(...under.map((span) => span.top));
  const floor = Math.max(...under.map((span) => span.bottom));
  const step = bubblePitch(size);
  const top = topInset + size / 2, lowest = height - size / 2;
  if (top > lowest) return [];
  // An event pin on the plot's floor keeps its own row, where the plot has one to spare.
  const overPins = Math.min(lowest, signalSpace(floorPins, x, size, ranked.length).above);
  const bottom = overPins >= top ? overPins : lowest;
  const space = signalSpace(pins, x, size, ranked.length);
  const distance = Math.max(clearance(faceSize), size / 2 + RING);
  const above = Math.min(ceiling - distance, bottom, space.above);
  const below = Math.max(floor + distance, top, space.below);
  // Slots that fit over the price or under it, whichever holds more.
  const fit = Math.max(above >= top ? Math.floor((above - top) / step) + 1 : 0, below <= bottom ? Math.floor((bottom - below) / step) + 1 : 0);
  const limit = Number.isFinite(space.above) && !fit ? 1 : stackLimit;
  // Leave one reachable group button for overflow, even if every trade is ours.
  const capacity = Math.floor((bottom - top) / step) + 1;
  const individual = ranked.length > capacity ? capacity - 1 : capacity;
  let room = Math.min(ranked.length, individual, roomFor(fit > own ? Math.min(stackLimit, fit) : limit));
  const stackOf = (shown: number) => (shown < ranked.length ? shown : shown - 1) * step;
  // Where the marks leave no gap for the whole stack, more of it folds rather than disappear.
  while (room > 0 && space.firstFree(top, bottom, stackOf(room)) === null) room--;
  const stack = stackOf(room);
  // Over the price first, stacking up; under it, stacking down, when the top bar leaves no room;
  // otherwise from the top edge down, so the bubbles still never pile on one spot. A bar dragged
  // off the plot anchors at the edge it left by.
  // A full-height candle can leave no margin. Keep the fallback clear of the signal.
  const start = space.firstFree(top, bottom, stack);
  // Sample the column again after zooming rather than create a hidden tap target.
  if (start === null) return [];
  const track = { above, below, top, bottom, step }, reach = faceSize / 2 + RING + SPACING;
  const spaceOf = (count: number): MarkSpace => {
    const extra = count < ranked.length ? moreWidth(ranked.length - count, faceSize) - faceSize : 0;
    return { left: x - reach, right: x + reach + extra, near: reach, far: reach + stackOf(count) };
  };
  // A single trade never folds, and the viewer keeps a face of their own.
  const beside = foldBeside(track, side, { most: room, least: Math.min(room, own || ranked.length === 1 ? 1 : 0) }, spaceOf, names);
  const at: Slots = beside?.at ?? ((slot) => clamp(start + stack - slot * step, top, bottom));
  const shown = ranked.slice(0, beside?.count ?? room);
  const folded = ranked.slice(shown.length).map((entry) => entry.person);
  const bubbles: Bubble[] = shown.map(({ person }, slot) => ({ kind: "person", key: personKey(person), person, x, y: at(slot) }));
  if (folded.length) bubbles.push({ kind: "more", key: `more:${side}:${placed[0]!.person.bar}`, people: folded, x, y: at(shown.length) });
  return bubbles;
}

/** The height of each bubble in a stack, counted out from its candle. */
type Slots = (slot: number) => number;
type Track = Readonly<{ above: number; below: number; top: number; bottom: number; step: number }>;
type Place = "over" | "under";

/** Where a stack stands over its candle or under it, clear of the names. Null where that side has no room. */
function slotsOn(place: Place, { above, below, top, bottom, step }: Track, space: MarkSpace, names: readonly NameBox[]): Slots | null {
  const stack = space.far - space.near;
  if (place === "over") {
    const up = pastNames(above, -1, space, names);
    return up - stack >= top ? (slot) => up - slot * step : null;
  }
  const down = pastNames(below, 1, space, names);
  return down + stack <= bottom ? (slot) => down + slot * step : null;
}

/**
 * How many faces a stack shows beside its candle, and where: a buy under it and a sell over it. What does not fit there,
 * or stands on a name, folds more of the stack before it changes sides. Where both sides stand on a name, the shortest
 * stack covers the least of it. Null where neither side holds the whole stack, names aside.
 */
function foldBeside(track: Track, side: Person["side"], { most, least }: Readonly<{ most: number; least: number }>, spaceOf: (count: number) => MarkSpace, names: readonly NameBox[]) {
  const [home, away] = side === "buy" ? ["under", "over"] as const : ["over", "under"] as const;
  const plain = slotsOn(home, track, spaceOf(most), []) ?? slotsOn(away, track, spaceOf(most), []);
  if (!plain) return null;
  const clearOn = (place: Place) => mostFaces(most, least, (count) => slotsOn(place, track, spaceOf(count), names));
  return clearOn(home) ?? clearOn(away) ?? { count: least, at: plain };
}

/** The most faces, from `most` down to `least`, whose stack has slots; null when none has. */
function mostFaces(most: number, least: number, slots: (count: number) => Slots | null): Readonly<{ count: number; at: Slots }> | null {
  for (let count = most; count >= least; count--) {
    const at = slots(count);
    if (at) return { count, at };
  }
  return null;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** The candles within `reach` px either side of `x`, counting each body (`halfBar` px either side of the bar). */
function drawnUnder(spans: readonly BarSpan[], x: number, reach: number, halfBar: number): BarSpan[] {
  const from = x - reach - halfBar, to = x + reach + halfBar;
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

/** A profile the lookup returned for a wallet, true from `sinceMs` (the earliest trade it was asked about) on. */
export type SeenProfile = Readonly<{ profile: TraderProfile; sinceMs: number }>;

/**
 * Folds trader-profile answers (keyed `address:timestampMs`) into what is known per
 * wallet. A profile counts from the earliest trade time it was returned for, so an
 * older trade is never credited to a profile linked after it. A later answer of nobody for a
 * time the profile covered says the trader took their name back: it is forgotten. `answers`
 * come oldest first. Returns `seen` itself when nothing changed.
 */
export function rememberProfiles(seen: ReadonlyMap<string, SeenProfile>, answers: readonly unknown[]): ReadonlyMap<string, SeenProfile> {
  const next = new Map(seen);
  for (const answer of answers) for (const { address, sinceMs, profile } of namedTimes(answer)) {
    if (profile) next.set(address, mergeProfile(next.get(address), profile, sinceMs));
    else if (profileAt(next, address, sinceMs)) next.delete(address);
  }
  // An answer still cached can name a trader a later one forgets, so compare where it ended.
  return next.size === seen.size && [...next].every(([address, known]) => seen.get(address) === known) ? seen : next;
}

/** One answer's wallets, each with the time asked about and who the naming rule says it was then. */
function namedTimes(answer: unknown) {
  const parsed = traderProfilesSchema.safeParse(answer && typeof answer === "object" && "profiles" in answer ? answer.profiles : answer);
  return Object.entries(parsed.data ?? {}).flatMap(([key, profile]) => {
    const split = key.lastIndexOf(":");
    const sinceMs = Number(key.slice(split + 1));
    return split < 0 || !Number.isSafeInteger(sinceMs) ? [] : [{ address: key.slice(0, split).toLowerCase(), sinceMs, profile }];
  });
}

/** One wallet after a new answer: `known` itself when it adds nothing. A changed profile (new avatar, new callsign) replaces the old one from its own time. */
function mergeProfile(known: SeenProfile | undefined, profile: TraderProfile, sinceMs: number): SeenProfile {
  const same = known?.profile.callsign === profile.callsign;
  if (known && same && known.sinceMs <= sinceMs && known.profile.avatarUrl === profile.avatarUrl) return known;
  return { profile, sinceMs: known && same ? Math.min(known.sinceMs, sinceMs) : sinceMs };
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
 * A row an open list keeps in place, under the name its trades carry in the chart's `people` now: a refreshed history
 * can take a name back. `held` itself when that changes nothing, or when the chart no longer holds its trades.
 */
export function heldPerson(held: Person, people: readonly Person[]): Person {
  const ids = new Set(held.trades.map(({ id }) => id));
  const found = people.filter(({ trades }) => trades.some(({ id }) => ids.has(id)));
  // A name taken back from one of the trades is taken back from the row.
  const now = found.find(({ address }) => address !== null) ?? found[0];
  // A row that has lost its name does not get it back from the trades that still carry one.
  if (!now || (now.address === null && held.trades.some(({ anonymous }) => anonymous))) return held;
  const current = new Map(found.flatMap(({ trades }) => trades).map(trade => [trade.id, trade]));
  const trades = held.trades.map(trade => current.get(trade.id) ?? trade);
  const same = now.address === held.address && now.profile?.callsign === held.profile?.callsign && now.profile?.avatarUrl === held.profile?.avatarUrl;
  if (same && trades.every((trade, index) => trade.anonymous === held.trades[index]!.anonymous)) return held;
  // The row's place, side and figures stay as they were: only who it is comes from now.
  const { bar, side, high, low, bought, sold, buys, sells, labels, own, followed, firstMs, lastMs } = held;
  const row = { bar, side, high, low, bought, sold, buys, sells, labels, own, followed, firstMs, lastMs, trades };
  return now.address === null ? { ...row, address: null, profile: now.profile } : { ...row, address: now.address };
}

/** The profile to show for a wallet's trade at `timestampMs`, if one is known for that time. */
export function profileAt(seen: ReadonlyMap<string, SeenProfile>, address: string, timestampMs: number): TraderProfile | null {
  const known = seen.get(address.toLowerCase());
  return known && timestampMs >= known.sinceMs ? known.profile : null;
}
