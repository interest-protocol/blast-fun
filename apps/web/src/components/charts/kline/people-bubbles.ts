import { dollarsText, servedUsd, shortAddress } from "@blast/core/lib/format.ts";
import { isActivityTrade, type ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { candleBucketStart, type CandleInterval } from "@blast/core/modules/launchpad-contract/venue-history.ts";
import { traderProfilesSchema, type TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { tradeWalletLabels, WALLET_LABELS, type WalletLabel } from "#web/components/launchpad/activity/wallet-labels.ts";
import { shiftDecimal } from "#web/components/launchpad/coin/coin-format.ts";
import { readableUsd } from "#web/lib/market-format.ts";
import { HOME_CHART_TRADES_MAX, type HomeChartTrade } from "@blast/core/web/contracts/coin-market.ts";
import type { Bar } from "./kline-model.ts";

type TraderIdentity = Readonly<{ address: string; profile?: never } | { address: null; profile: TraderProfile }>;

/** One trade by a wallet or public profile. `id` is the activity row's position, unique per event. */
export type PersonTrade = TraderIdentity & Readonly<{ anonymous?: true; id: string; timestampMs: number; side: "buy" | "sell"; usd: number | null; labels: readonly WalletLabel[] }>;

/** One trader on one bar. `bought`/`sold` are USD, null when a trade's size is unknown. */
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
  lastMs: number;
  /** Every trade the wallet made on the bar, newest first. */
  trades: readonly PersonTrade[];
}>;

/** Trades from the activity rows, sized in USD (the indexer's figure, else quote × the quote's USD price). */
export function personTrades(rows: readonly ActivityRow[], deployer: string | null, quoteDecimals: number | null, quoteUsd: string | null): PersonTrade[] {
  return rows.flatMap((row): PersonTrade[] => {
    if (!row.actor || !isActivityTrade(row)) return [];
    const quote = row.amounts.quote;
    let usd: number | null = null;
    if (row.volumeUsd !== undefined) usd = servedUsd(row.volumeUsd, quote);
    else if (row.actor !== deployer && quote !== undefined && quoteDecimals !== null && quoteUsd !== null) usd = Number(shiftDecimal(quote.toString(), -quoteDecimals)) * Number(quoteUsd);
    const side = row.kind === "curve_buy" || row.kind === "venue_buy" ? "buy" : "sell";
    return [{ id: row.position, address: row.actor, timestampMs: row.timestampMs, side, usd: usd !== null && Number.isFinite(usd) ? usd : null, labels: tradeWalletLabels(row, deployer) }];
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
export function includeCreatorTrades(activity: PersonTrade[], history: readonly HomeChartTrade[] | undefined, launcher: string | null, retained: readonly PersonTrade[] = []): PersonTrade[] {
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
      usd: trade.usd === null ? null : servedUsd(trade.usd, trade.quote_atoms) });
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

/** A wallet that both bought and sold on a bar: sizes decide when both are known, otherwise the count of trades does. */
function netSide({ bought, sold, buys, sells }: Readonly<{ bought: number | null; sold: number | null; buys: number; sells: number }>): Person["side"] {
  if (!buys || !sells) return buys ? "buy" : "sell";
  const boughtMore = bought !== null && sold !== null ? bought >= sold : buys >= sells;
  return boughtMore ? "buy" : "sell";
}

const addUsd = (total: number | null, usd: number | null) => total === null || usd === null ? null : total + usd;

export function traderKey(trader: TraderIdentity) {
  return trader.address ?? trader.profile.callsign;
}

/** One person per trader per bar. Coin-wide trades land only on the bar for their own time bucket. */
export function barPeople(trades: readonly PersonTrade[], bars: readonly Bar[], own: ReadonlySet<string>, callsign?: string, interval?: CandleInterval): Person[] {
  type Held = { identity: TraderIdentity; index: number; bought: number | null; sold: number | null; buys: number; sells: number; labels: Set<WalletLabel>; lastMs: number; trades: PersonTrade[] };
  const held = new Map<string, Held>();
  for (const trade of trades) {
    const index = barIndex(bars, trade.timestampMs);
    if (index === null || (interval && bars[index]!.timestamp !== candleBucketStart(interval, trade.timestampMs))) continue;
    // One launcher per launch, even when only some events have public profiles.
    const key = `${index}:${trade.labels.includes("deployer") ? "@launcher" : traderKey(trade)}`;
    const person: Held = held.get(key) ?? {
      identity: trade.address === null ? { address: null, profile: trade.profile } : { address: trade.address },
      index, bought: 0, sold: 0, buys: 0, sells: 0, labels: new Set(), lastMs: trade.timestampMs, trades: [],
    };
    // A named event cannot reveal its account for a trade before naming.
    if (trade.address !== null) person.identity = { address: trade.address };
    if (trade.side === "buy") { person.buys++; person.bought = addUsd(person.bought, trade.usd); } else { person.sells++; person.sold = addUsd(person.sold, trade.usd); }
    person.trades.push(trade);
    for (const label of trade.labels) person.labels.add(label);
    person.lastMs = Math.max(person.lastMs, trade.timestampMs);
    held.set(key, person);
  }
  const people = [...held.values()].map((person): Person => {
    const bar = bars[person.index]!;
    const side = netSide(person);
    return {
      ...person.identity, bar: bar.timestamp, side, high: bar.high, low: bar.low,
      bought: person.buys ? person.bought : null, sold: person.sells ? person.sold : null, buys: person.buys, sells: person.sells,
      labels: LABEL_ORDER.filter((label) => person.labels.has(label)),
      own: person.identity.address === null ? person.identity.profile.callsign === callsign : own.has(person.identity.address.toLowerCase()),
      lastMs: person.lastMs,
      trades: [...person.trades].sort((a, b) => b.timestampMs - a.timestampMs),
    };
  });
  return people.sort((a, b) => priority(b) - priority(a) || b.lastMs - a.lastMs);
}

function priority(person: Person): number {
  return person.own ? 2 : Number(person.labels.includes("deployer"));
}

/** A bar on screen: its x, and the y of its high (`top`) and low (`bottom`), in px. */
export type BarSpan = Readonly<{ x: number; top: number; bottom: number }>;
type Placed = Readonly<{ person: Person; point: BarSpan }>;
export type Bubble =
  | Readonly<{ kind: "person"; key: string; person: Person; x: number; y: number }>
  | Readonly<{ kind: "more"; key: string; people: readonly Person[]; x: number; y: number }>;

/** Bubbles one column holds before the rest fold into "+N". */
export const STACK_LIMIT = 3;
/** Empty space between a bubble's edge and the price it floats over, in bubbles: one bubble height. */
const GAP = 1;
/** Px of the ring drawn around each bubble. */
export const RING = 2;
/** Empty px between two bubbles' rings, side by side or stacked. */
const SPACING = 2;
/** Px from one bubble's centre to the next one's: the bubble, both rings and the space between them, so no two ever touch. */
export const bubblePitch = (size: number) => size + 2 * RING + SPACING;
/** Px wide a "+N" bubble is (no ring): `size` for "+9", wider for "+99", so the layout knows where the next column may start. */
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
export type DrawnPrice = Readonly<{
  /** Px at the top of the price pane that bubbles keep clear of. */
  topInset?: number;
  stackLimit?: number;
  /** Keep the visual gap independent of an enlarged touch target. */
  faceSize?: number;
  /** The bars on screen, in px: candles' high and low. */
  spans?: readonly BarSpan[];
  /** Interactive signal targets stay reachable even when a candle fills the pane. */
  pins?: readonly { x: number; y: number; hit?: number }[];
  /** Half a drawn candle's width in px, so a wide candle beside a column counts as under it. */
  halfBar?: number;
}>;

/**
 * Where each bubble goes. Bubbles `size` px wide share a column when their bars are
 * closer than one `bubblePitch` (zoomed out), and no two bubbles, rings included,
 * overlap: columns keep a pitch apart, a column moves just clear of a wide "+N" before it
 * while it stays over its own traders and otherwise joins that column, and a column
 * stacks one pitch per bubble (overflow folds into one group on a short plot). Each column sits over its own traders. A column shows up to `STACK_LIMIT` people, the
 * viewer’s own first, then tagged wallets, then the newest, and folds the
 * rest into one "+N". Every column floats one bubble height (`GAP`) over the highest
 * price drawn under it, its own bars' and any of `drawn.spans` within reach, and stacks up from there; a column with no room above goes the
 * same gap under the lowest price instead. Nothing goes above `drawn.topInset` px.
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
  return placeColumns(columnsOf(anchored, bubblePitch(size)), size, (column, least) => stackColumn(column, height, size, least, drawn));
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
      const joined = [...previous.people, ...people];
      placed[placed.length - 1] = { people: joined, bubbles: stack(joined, previous.least), least: previous.least };
    } else placed.push({ people, bubbles: stack(people, least), least });
  }
  return placed.flatMap((column) => column.bubbles);
}

/** Px of a column's right edge, rings aside: its widest bubble, a "+N" counted at its full width. */
const rightEdge = (stack: readonly Bubble[], size: number) =>
  Math.max(...stack.map((bubble) => bubble.x - size / 2 + (bubble.kind === "more" ? moreWidth(bubble.people.length, size) : size)));

function signalSpace(pins: NonNullable<DrawnPrice["pins"]>, x: number, size: number, count: number) {
  const left = x - size / 2 - RING;
  const right = left + moreWidth(count, size) + 2 * RING;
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
function stackColumn(placed: readonly Placed[], height: number, size: number, least: number, { topInset = 0, stackLimit = STACK_LIMIT, faceSize = size, spans = [], pins = [], halfBar = 0 }: DrawnPrice): Bubble[] {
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
  const top = topInset + size / 2, bottom = height - size / 2;
  if (top > bottom) return [];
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
  const room = Math.min(individual, roomFor(fit > own ? Math.min(stackLimit, fit) : limit));
  const shown = ranked.slice(0, room);
  const folded = ranked.slice(room).map((entry) => entry.person);
  const slots = shown.length + (folded.length ? 1 : 0);
  const stack = (slots - 1) * step;
  // Over the price first, stacking up; under it, stacking down, when the top bar leaves no room;
  // otherwise from the top edge down, so the bubbles still never pile on one spot. A bar dragged
  // off the plot anchors at the edge it left by.
  // A full-height candle can leave no margin. Keep the fallback clear of the signal.
  const start = space.firstFree(top, bottom, stack);
  // Sample the column again after zooming rather than create a hidden tap target.
  if (start === null) return [];
  let at = (slot: number) => clamp(start + stack - slot * step, top, bottom);
  if (above - stack >= top) at = (slot) => above - slot * step;
  else if (below + stack <= bottom) at = (slot) => below + slot * step;
  const bubbles: Bubble[] = shown.map(({ person }, slot) => ({ kind: "person", key: `${person.bar}:${traderKey(person)}`, person, x, y: at(slot) }));
  if (folded.length) bubbles.push({ kind: "more", key: `more:${placed[0]!.person.bar}`, people: folded, x, y: at(shown.length) });
  return bubbles;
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
 * older trade is never credited to a profile linked after it. Returns `seen` itself
 * when nothing changed.
 */
export function rememberProfiles(seen: ReadonlyMap<string, SeenProfile>, answers: readonly unknown[]): ReadonlyMap<string, SeenProfile> {
  let next: Map<string, SeenProfile> | null = null;
  for (const answer of answers) {
    const parsed = traderProfilesSchema.safeParse(answer && typeof answer === "object" && "profiles" in answer ? answer.profiles : answer);
    if (!parsed.success) continue;
    for (const [key, profile] of Object.entries(parsed.data)) {
      const split = key.lastIndexOf(":");
      const address = key.slice(0, split).toLowerCase();
      const sinceMs = Number(key.slice(split + 1));
      if (!profile || split < 0 || !Number.isSafeInteger(sinceMs)) continue;
      const merged = mergeProfile((next ?? seen).get(address), profile, sinceMs);
      if (!merged) continue;
      next ??= new Map(seen);
      next.set(address, merged);
    }
  }
  return next ?? seen;
}

/** What a new answer changes for one wallet, or null when it adds nothing. A changed profile (new avatar, new callsign) replaces the old one from its own time. */
function mergeProfile(known: SeenProfile | undefined, profile: TraderProfile, sinceMs: number): SeenProfile | null {
  const same = known?.profile.callsign === profile.callsign;
  if (known && same && known.sinceMs <= sinceMs && known.profile.avatarUrl === profile.avatarUrl) return null;
  return { profile, sinceMs: known && same ? Math.min(known.sinceMs, sinceMs) : sinceMs };
}

/** Cached profiles must cover every trade on the candle. Public history can explicitly withhold a name. */
export function bubbleProfile(person: Person, seen: ReadonlyMap<string, SeenProfile>, own: TraderProfile | null): TraderProfile | null {
  if (person.address === null) return person.profile;
  const first = person.trades.at(-1);
  if (!first || person.trades.some(trade => trade.anonymous)) return null;
  return person.own ? own : profileAt(seen, person.address, first.timestampMs);
}

/** The profile to show for a wallet's trade at `timestampMs`, if one is known for that time. */
export function profileAt(seen: ReadonlyMap<string, SeenProfile>, address: string, timestampMs: number): TraderProfile | null {
  const known = seen.get(address.toLowerCase());
  return known && timestampMs >= known.sinceMs ? known.profile : null;
}
