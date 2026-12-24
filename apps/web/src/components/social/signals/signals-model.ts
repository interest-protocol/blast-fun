import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { SignalPerson, SignalTrade, SocialSignals } from "@blast/core/web/contracts/signals.ts";
import { ago, atomsValue, bxUsd, countWords, dollarsText, fillPct, HIDDEN_AMOUNT, NO_VALUE, personName, shortDollars, shortQty, signPct, timeUntil } from "@blast/core/web/format.ts";
import { bondingPercent } from "#web/components/blast-ui/kit/Tile.tsx";
import { deltaDir } from "#web/components/blast-ui/kit/Delta.tsx";
import type { ClaimTarget } from "../claim/claims.ts";

/**
 * The Signals page's rules, without a browser: which row a signal is, what a person's share of it is,
 * and the words and figures it shows. The screen owns the reads, the clock and the live prices.
 */

/** The page's groups, in its order. */
export const SIGNAL_GROUPS = { you: "You", buys: "Buys", sells: "Sells", bonding: "Bonding", presales: "Presales", moves: "Moves" } as const;
export type SignalGroup = keyof typeof SIGNAL_GROUPS;
export type SignalKind = "all" | SignalGroup;
/** The page's one switch. What else a followed person did comes last on the page and has no place here. */
export const SIGNAL_KINDS: readonly Readonly<{ value: SignalKind; label: string }>[] = [
  { value: "all", label: "All" },
  ...(["you", "buys", "sells", "bonding", "presales"] as const).map(value => ({ value, label: SIGNAL_GROUPS[value] })),
];

type Note = SocialSignals["payouts"][number];
type Bonding = SocialSignals["bonding"][number];
type Presale = SocialSignals["presales"][number];
type Account = NonNullable<SignalPerson["account"]>;
type Tone = "up" | "down" | null;
type LiveCurve = Partial<Pick<NonNullable<Bonding["curve"]>, "lifecycle" | "progress_bps" | "quote_remaining">> | null | undefined;

/** A coin's mark: what draws its logo or its letter. */
export type SignalMark = Readonly<{ key: string; coinType: string | null; symbol: string; icon: string | null }>;
export type SignalFace = Readonly<{ callsign: string; name: string; src: string | null }>;

/** Something of the reader's own that the notifications do not carry: a holder reward, a finished order. */
export type OwnSignal = Readonly<{ mark: SignalMark; title: string; line: string; value: string; note?: string; tone: Tone; href: string }>;

type Item<Group extends SignalGroup, Rest> = Readonly<{ group: Group; key: string; at: number; isNew: boolean }> & Readonly<Rest>;
export type SignalItem =
  | Item<"buys" | "sells", { trade: SignalTrade }>
  | Item<"bonding", { bonding: Bonding; people: readonly SignalPerson[] }>
  | Item<"presales", { presale: Presale }>
  | Item<"you" | "moves", { note: Note }>
  | Item<"you", { own: OwnSignal }>;

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

function tradeItem(trade: SignalTrade, page: number): SignalItem {
  return { group: trade.side === "buy" ? "buys" : "sells", key: `${trade.side}:${trade.coin.coin_key}:${page}`, at: trade.last_ms, isNew: trade.new, trade };
}

function noteItem(group: "you" | "moves", note: Note): SignalItem {
  return { group, key: `note:${note.id}`, at: note.occurred_at_ms, isNew: !note.read, note };
}

/** One page of the read, as rows. An older page's trades are rows of their own: a week's total never changes under the reader. */
export function signalItems(page: SocialSignals, index = 0): readonly SignalItem[] {
  const buyers = new Map(page.trades.filter(({ side }) => side === "buy").map(({ coin, people }) => [coin.coin_key, people]));
  return [
    ...page.trades.map(trade => tradeItem(trade, index)),
    ...page.bonding.map((bonding): SignalItem => ({
      group: "bonding", key: `bonding:${bonding.note.coin?.coin_key ?? bonding.note.id}`, at: bonding.note.occurred_at_ms, isNew: bonding.new,
      bonding, people: buyers.get(bonding.note.coin?.coin_key ?? "") ?? [],
    })),
    ...page.presales.map((presale): SignalItem => ({
      group: "presales", key: `presale:${presale.note.presale?.presale_id ?? presale.note.id}`, at: presale.note.occurred_at_ms, isNew: presale.new, presale,
    })),
    ...page.payouts.map(note => noteItem("you", note)),
    ...page.moves.map(note => noteItem("moves", note)),
  ];
}

/** Whether the page has a row this account has not seen. */
export function hasNew(page: SocialSignals): boolean {
  return signalItems(page).some(({ isNew }) => isNew);
}

/** The page after a visit: nothing on it is new any more. */
export function seenPage(page: SocialSignals): SocialSignals {
  const old = <Row extends Readonly<{ new: boolean }>>(row: Row): Row => ({ ...row, new: false });
  const read = (note: Note): Note => ({ ...note, read: true });
  return {
    ...page, trades: page.trades.map(trade => ({ ...old(trade), people: trade.people.map(old) })), bonding: page.bonding.map(old),
    presales: page.presales.map(old), payouts: page.payouts.map(read), moves: page.moves.map(read),
  };
}

/** Each row once: the first one wins, so an older page never repeats a coin's state now. */
export function uniqueItems<T extends Readonly<{ key: string }>>(items: readonly T[]): readonly T[] {
  const seen = new Set<string>();
  return items.filter(({ key }) => !seen.has(key) && seen.add(key));
}

/**
 * The rows a visit shows: those it opened with, in the order and under the day it opened them, with today's figures.
 * What arrives later waits, so a row never moves the button a reader is about to press.
 */
export function steady<T extends Readonly<{ key: string; isNew: boolean; at?: number }>>(opened: readonly T[], live: readonly T[]): Readonly<{ rows: readonly T[]; waiting: readonly T[] }> {
  const now = new Map(live.map(row => [row.key, row]));
  const known = new Set(opened.map(row => row.key));
  return {
    // Reading a row marks it read on the server; for this visit it stays new.
    rows: opened.map(row => {
      const current = now.get(row.key);
      return current ? { ...current, at: row.at, isNew: row.isNew || current.isNew } : row;
    }),
    waiting: live.filter(row => !known.has(row.key)),
  };
}

const face = (account: Account): SignalFace => ({ callsign: account.callsign, name: personName(account), src: account.avatar_url });
const faces = (people: readonly SignalPerson[]) => people.flatMap(({ account }) => account ? [face(account)] : []);

/** Who a row is about, the largest share first. */
function facesOf(item: SignalItem): readonly SignalFace[] {
  if ("trade" in item) return faces(item.trade.people);
  if ("presale" in item) return faces(item.presale.people);
  if ("own" in item) return [];
  const actor = "note" in item ? item.note.actor : item.bonding.note.actor;
  const others = "people" in item ? faces(item.people) : [];
  return actor ? [face(actor), ...others.filter(({ callsign }) => callsign !== actor.callsign)] : others;
}

/** The people on the page, once each, by who did something last. */
export function signalPeople(items: readonly SignalItem[]): readonly SignalFace[] {
  const people = items.toSorted((a, b) => b.at - a.at).flatMap(facesOf);
  return [...new Map(people.map(person => [person.callsign, person])).values()];
}

const shareOf = (people: readonly SignalPerson[], callsign: string) => people.find(({ account }) => account?.callsign === callsign);

/** Whether a share is new: the server says so, or this device knows the row was not on screen yet, which names no one. */
const newShare = (row: Readonly<{ new: boolean }>, share: SignalPerson, isNew: boolean) => share.new || (isNew && !row.new);

/** The row as one person made it: their share, never the group's. Null when they had no part in it. */
export function personItem(item: SignalItem, callsign: string): SignalItem | null {
  if (!facesOf(item).some(person => person.callsign === callsign)) return null;
  if ("presale" in item) {
    const share = shareOf(item.presale.people, callsign);
    return share ? { ...item, isNew: newShare(item.presale, share, item.isNew), presale: { ...item.presale, people: [share] } } : null;
  }
  if ("bonding" in item) {
    const share = shareOf(item.people, callsign);
    return { ...item, people: share ? [share] : [] };
  }
  if (!("trade" in item)) return item;
  const share = shareOf(item.trade.people, callsign)!;
  const { trades, usd, price_usd, first_ms, last_ms } = share;
  return { ...item, at: last_ms, isNew: newShare(item.trade, share, item.isNew), trade: { ...item.trade, trades, usd, price_usd, first_ms, last_ms, new: share.new, people: [share] } };
}

/** Whether one person's row says all that is new of it. */
function saysAll(item: SignalItem, callsign: string): boolean {
  const people = "trade" in item ? item.trade.people : "presale" in item ? item.presale.people : [];
  const fresh = people.filter(share => share.new);
  return (fresh.length ? fresh : people).every(({ account }) => account?.callsign === callsign);
}

/** A new row of a visit: when it last changed, and whether the reader has all of it before them. */
export type NewRow = Readonly<{ key: string; at: number; onScreen: boolean }>;

/** What is new of the rows a visit opened with, as they are `live` now, and which of them are among the `shown` ones. */
export function newRows(opened: readonly SignalItem[], live: readonly SignalItem[], shown: readonly SignalItem[], person: string | null): readonly NewRow[] {
  const now = new Map(live.map(item => [item.key, item]));
  const visible = new Set(shown.flatMap(({ isNew, key }) => isNew ? [key] : []));
  return opened.flatMap(item => {
    const current = now.get(item.key);
    if (!item.isNew && !current?.isNew) return [];
    const latest = current && current.at > item.at ? current : item;
    return [{ key: item.key, at: latest.at, onScreen: visible.has(item.key) && (person === null || saysAll(latest, person)) }];
  });
}

/** One person's rows, by when they did it; everybody's when nobody is picked. */
export function itemsOf(items: readonly SignalItem[], person: string | null): readonly SignalItem[] {
  return person === null ? items : items.flatMap(item => personItem(item, person) ?? []).toSorted((a, b) => b.at - a.at);
}

function sumDollars(trades: readonly SignalTrade[]): string {
  const known = trades.filter(({ usd }) => usd !== null);
  if (trades.length && !known.length) return NO_VALUE;
  const total = dollars(known.reduce((sum, { usd }) => sum + Number(usd), 0));
  // A trade without a price makes the total a floor, and says so.
  return known.length === trades.length ? total : `${total}+`;
}

/** What one person did in the last week. */
export function personWeek(items: readonly SignalItem[], callsign: string, now: number): Readonly<{ bought: string; sold: string; coins: number }> {
  const trades = items.flatMap(item => {
    const own = item.at > now - WEEK_MS ? personItem(item, callsign) : null;
    return own && "trade" in own ? [own.trade] : [];
  });
  const of = (side: SignalTrade["side"]) => sumDollars(trades.filter(trade => trade.side === side));
  return { bought: of("buy"), sold: of("sell"), coins: new Set(trades.map(({ coin }) => coin.coin_key)).size };
}

/** The words a search looks through on one row. */
export function signalWords(item: SignalItem): readonly (string | null | undefined)[] {
  const who = facesOf(item).flatMap(({ callsign, name }) => [callsign, name]);
  if ("trade" in item) return [item.trade.coin.symbol, item.trade.coin.name, item.trade.coin.coin_type, ...who];
  if ("own" in item) return [item.own.title, item.own.mark.symbol];
  const note = noteOf(item);
  return [note.title, note.coin?.symbol, note.coin?.name, note.presale?.symbol, note.presale?.name, ...who];
}

function noteOf(item: Exclude<SignalItem, { trade: SignalTrade } | { own: OwnSignal }>): Note {
  if ("bonding" in item) return item.bonding.note;
  return "presale" in item ? item.presale.note : item.note;
}

/** One row of the page, in words. */
export type SignalRow = Readonly<{
  key: string;
  at: number;
  mark: SignalMark;
  /** The curve's fill, drawn around the mark; null for no ring. */
  ring: number | null;
  name: string;
  isNew: boolean;
  faces: readonly SignalFace[];
  /** The coin's own dev did it, or its launcher once somebody else is the dev. */
  role: "Dev" | "Launcher" | null;
  sub: string;
  value: string;
  tone: Tone;
  note: string;
  noteTone: Tone;
  href: string;
  /** The coin a Buy on this row buys; null for none. */
  buy: string | null;
}>;

/** What a row needs from the page: the clock, a coin's price now, and what the reader holds of it. */
export type SignalFacts = Readonly<{
  now: number;
  priceOf: (coinType: string) => string | null;
  /** Its curve now, ahead of the one the page came with. */
  curveOf: (coinType: string) => LiveCurve;
  /** "$84", or null when the reader holds none that is known. */
  heldOf: (coinType: string) => string | null;
  /** One person's rows leave their name out. */
  person: string | null;
  /** The reader hides their own amounts. */
  hidden: boolean;
}>;

const pastText = (at: number, now: number) => {
  const age = ago(at, now);
  return age === "now" ? "just now" : age;
};
const line = (...parts: readonly (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");

/** "$12.50", "$1,240", "$1.26M": read at once, whatever the size. */
const dollars = (usd: string | number) => Number(usd) < 100_000 ? bxUsd(Number(usd)) : shortDollars(Number(usd));

/** What the people behind a trade are to its coin: its dev before its launcher, when both traded. */
export function roleOf(people: readonly SignalPerson[]): SignalRow["role"] {
  if (people.some(({ role }) => role === "dev")) return "Dev";
  return people.some(({ role }) => role === "launcher") ? "Launcher" : null;
}

/** "Mira", "Mira, Cussy", "Mira +2". */
export function namesText(people: readonly SignalFace[]): string {
  const [first, second] = people;
  if (!first) return "";
  if (people.length > 2) return `${first.name} +${people.length - 1}`;
  return second ? `${first.name}, ${second.name}` : first.name;
}

/** How far a coin moved since the average price of those trades; empty while either price is unknown. */
export function moveSince(price: string | null, base: string | null): Readonly<{ text: string; tone: Tone }> {
  const change = Number(price) > 0 && Number(base) > 0 ? (Number(price) / Number(base) - 1) * 100 : Number.NaN;
  if (!Number.isFinite(change)) return { text: "", tone: null };
  const dir = deltaDir(change);
  if (dir === "flat") return { text: "0%", tone: null };
  // Tenths matter only in a small move.
  const size = Math.abs(change) < 10 ? Math.round(change * 10) / 10 : Math.round(change);
  return { text: change >= 10_000 ? `+${shortQty(change)}%` : signPct(size), tone: dir };
}

const NO_FIGURES = { ring: null, faces: [], role: null, tone: null, note: "", noteTone: null, buy: null } as const;

function tradeRow({ trade, ...item }: Extract<SignalItem, { trade: SignalTrade }>, { now, priceOf, heldOf, person }: SignalFacts): SignalRow {
  const { coin, side, trades, usd, people } = trade;
  const role = roleOf(people);
  const who = person ? [] : faces(people);
  const since = moveSince(priceOf(coin.coin_type), trade.price_usd);
  const held = role && side === "sell" ? heldOf(coin.coin_type) : null;
  const count = trades > 1 || person ? countWords(trades, side, `${side}s`) : null;
  return {
    ...NO_FIGURES, key: item.key, at: item.at, isNew: item.isNew,
    mark: coinMark(coin), name: coin.symbol || coin.name, faces: who, role,
    sub: line(held ? `You hold ${held}` : namesText(who), count, pastText(trade.last_ms, now)),
    value: usd === null ? "" : dollars(usd), note: since.text, noteTone: since.tone,
    href: coinPagePath(coin.coin_type), buy: side === "buy" ? coin.coin_type : null,
  };
}

const coinMark = (coin: SignalTrade["coin"]): SignalMark => ({ key: coin.coin_key, coinType: coin.coin_type, symbol: coin.symbol || coin.name, icon: coin.icon_url || null });

function noteMark(note: Note): SignalMark {
  const coin = note.coin ?? note.presale;
  if (!coin) return { key: note.id, coinType: null, symbol: note.title, icon: null };
  return { key: "coin_key" in coin ? coin.coin_key : coin.presale_id, coinType: coin.coin_type ?? null, symbol: coin.symbol || coin.name, icon: coin.icon_url || null };
}

/** Where a curve stands now: its fill over what is left, or where the coin trades since. */
function curveFigures(curve: Bonding["curve"], note: Note): Readonly<{ value: string; note: string; ring: number | null }> {
  if (note.kind === "graduated" || curve?.lifecycle === "migrated") return { value: "Graduated", note: note.kind === "graduated" ? note.sub : "", ring: null };
  if (curve?.lifecycle === "migration_ready") return { value: "100%", note: "Graduating", ring: 100 };
  if (curve === null || curve.progress_bps === null) return { value: "", note: "", ring: null };
  const progress = curve.progress_bps / 100;
  const left = atomsValue(curve.quote_remaining, curve.quote_decimals);
  return { value: `${bondingPercent(progress)}%`, note: left === null ? "" : `${shortQty(left)} ${curve.quote_symbol ?? ""}`.trim() + " to go", ring: progress };
}

function bondingRow(item: Extract<SignalItem, { bonding: Bonding }>, { now, curveOf }: SignalFacts): SignalRow {
  const { note } = item.bonding;
  const who = facesOf(item);
  const mark = noteMark(note);
  const curve = item.bonding.curve && { ...item.bonding.curve, ...(mark.coinType ? curveOf(mark.coinType) : null) };
  const launched = note.actor !== null;
  const { value, note: left, ring } = curveFigures(curve, note);
  const people = launched ? `${personName(note.actor)} launched it` : who.length ? `${namesText(who)} ${who.length > 1 ? "are" : "is"} in` : "";
  return {
    ...NO_FIGURES, key: item.key, at: item.at, isNew: item.isNew, mark, ring, name: mark.symbol,
    faces: launched ? who.slice(0, 1) : who, sub: line(people, (!who.length || launched) && pastText(note.occurred_at_ms, now)), value, note: left, href: note.href, buy: mark.coinType,
  };
}

const PHASE_WORDS = { funded: ["Funded", "Trading soon"], trading: ["Trading", "Open now"], cancelled: ["Cancelled", ""], closed: ["Ended", ""] } as const;

/** What a sale's clock says now. */
function saleFigures({ phase, start_ms, end_ms, note }: Presale, now: number): readonly [string, string] {
  if (note.kind === "claim") return ["Ended", phase === "cancelled" ? "Refund ready" : "Claim ready"];
  if (phase === "pending") return start_ms && start_ms > now ? [shortTime(start_ms, now), "Opens"] : ["Soon", "Opens"];
  if (phase === "open") return end_ms && end_ms > now ? [shortTime(end_ms, now), "Closes"] : PHASE_WORDS.closed;
  return PHASE_WORDS[phase];
}

/** One unit is enough to know whether to look now: "42m", "3h", "2d". */
const shortTime = (at: number, now: number) => timeUntil(at, now).split(" ")[0]!;

function presaleRow(item: Extract<SignalItem, { presale: Presale }>, { now, person, hidden }: SignalFacts): SignalRow {
  const { presale } = item;
  const mark = noteMark(presale.note);
  const who = person ? [] : faces(presale.people);
  const full = presale.phase === "open" && presale.filled_bps !== null ? `${fillPct(presale.filled_bps)}% full` : null;
  const share = person ? presale.people[0]?.usd : null;
  const [value, note] = saleFigures(presale, now);
  const people = share ? `${dollars(share)} in` : who.length > 1 && full ? null : namesText(who);
  // "Your $250 refund is ready" says what the reader put in.
  const words = hidden ? "" : presale.note.sub;
  return {
    ...NO_FIGURES, key: item.key, at: item.at, isNew: item.isNew, mark, name: mark.symbol, faces: who,
    sub: people || who.length || full ? line(people, full) : words || pastText(presale.note.occurred_at_ms, now), value, note, href: presale.note.href,
  };
}

/** The server's words for a payout, in the page's: only an invite share is one today. An alert keeps its own title. */
const isInviteShare = (note: Note) => note.href === "/invites";

function noteRow(item: Extract<SignalItem, { note: Note }>, { now, hidden }: SignalFacts): SignalRow {
  const { note } = item;
  const row = { ...NO_FIGURES, key: item.key, at: item.at, isNew: item.isNew, href: note.href };
  const when = pastText(item.at, now);
  if (item.group === "moves") {
    const mark = noteMark(note);
    return { ...row, mark, name: mark.symbol, faces: note.actor ? [face(note.actor)] : [], sub: note.title, value: when };
  }
  if (isInviteShare(note)) return { ...row, mark: { key: "invites", coinType: null, symbol: "Invites", icon: null }, name: "Invite share paid", sub: line("Invites", when), value: note.sub && hidden ? HIDDEN_AMOUNT : note.sub, tone: "up" };
  return { ...row, mark: noteMark(note), name: note.title, sub: line(note.coin?.symbol ?? note.presale?.symbol, !hidden && note.sub, when), value: "" };
}

function ownRow({ own, ...item }: Extract<SignalItem, { own: OwnSignal }>, { now, hidden }: SignalFacts): SignalRow {
  return {
    ...NO_FIGURES, key: item.key, at: item.at, isNew: item.isNew, mark: own.mark, name: own.title,
    sub: line(own.mark.symbol, own.line, pastText(item.at, now)), value: hidden ? HIDDEN_AMOUNT : own.value, tone: own.tone, note: hidden ? "" : own.note ?? "", href: own.href,
  };
}

export function signalRow(item: SignalItem, facts: SignalFacts): SignalRow {
  if ("trade" in item) return tradeRow(item, facts);
  if ("bonding" in item) return bondingRow(item, facts);
  if ("presale" in item) return presaleRow(item, facts);
  return "own" in item ? ownRow(item, facts) : noteRow(item, facts);
}

/** When a row belongs to, for an opened group. A state now (Bonding, Presales) has no day. */
export function dayOf(at: number, now: number): "Today" | "This week" | "Older" {
  if (new Date(at).toDateString() === new Date(now).toDateString()) return "Today";
  return at > now - WEEK_MS ? "This week" : "Older";
}

/** What You keeps its place for: a read on its way, one that failed, or what came of it. */
export type YouPlace = "loading" | "failed" | "kept" | null;
/** Rows of a group's skeleton, and of the place You keeps. */
export const PLACE_ROWS = 3;

/** Rows of a group before "See all". You stands beside Do now, and both hold five. In a kept place the last row says what is missing. */
function firstRows(group: SignalGroup, you: YouPlace): number {
  if (group !== "you") return PLACE_ROWS;
  if (you === null) return 5;
  return you === "failed" ? PLACE_ROWS - 1 : PLACE_ROWS;
}

/** The page's groups for one choice of kind. Only the rows on screen are kept: the rest are counted. */
export function signalGroups(items: readonly SignalItem[], { kind, limit, you = null }: Readonly<{ kind: SignalKind; limit: number; you?: YouPlace }>) {
  return (Object.keys(SIGNAL_GROUPS) as SignalGroup[]).filter(group => kind === "all" || kind === group).map(group => {
    const all = items.filter(item => item.group === group);
    return { group, total: all.length, items: all.slice(0, kind === "all" ? firstRows(group, you) : limit), fresh: all.filter(({ isNew }) => isNew).length };
  });
}

/* Do now */

/** One thing worth pressing now, with the one press that does it. */
export type ToDo = Readonly<{
  key: string;
  isNew: boolean;
  mark: SignalMark;
  /** What it is: "Creator fees", "Dev sold $900". */
  name: string;
  /** How much, after the coin: "12.5 SUI", "You hold $84". */
  detail: string;
  /** What it is worth now, when known. */
  usd: number | null;
  /** Part of it has no price, so the worth is a floor: "$41+". */
  floor?: boolean;
  /** A coin's move instead of a worth. */
  change?: Readonly<{ text: string; tone: Tone }>;
  href: string;
  /** `open` claims on the page it links to; `wallet` sets one up first; `sold` was a buy until the coin's dev or launcher sold. */
  act: Readonly<{ kind: "claim"; target: ClaimTarget }> | Readonly<{ kind: "sold"; by: SignalRow["role"] }> | Readonly<{ kind: "open" | "wallet" | "sell" | "buy" }>;
}>;

/** Claims shown before "See all": the page stays a short list. */
export const CLAIMS_SHOWN = 3;
/** How many people make "several". */
const SEVERAL = 3;
/** A move older than a day is no longer something to do now. */
const NOW_MS = DAY_MS;

/** What these people did of a row. */
function partOf(trade: SignalTrade, people: readonly SignalPerson[]): SignalTrade {
  const usd = people.some(person => person.usd === null) ? null : String(people.reduce((sum, person) => sum + Number(person.usd), 0));
  const coins = people.reduce((sum, person) => sum + Number(person.usd) / Number(person.price_usd), 0);
  return {
    ...trade, people, usd, price_usd: usd !== null && coins > 0 && Number.isFinite(coins) ? String(Number(usd) / coins) : null,
    trades: people.reduce((sum, person) => sum + person.trades, 0), new: people.some(person => person.new),
    first_ms: Math.min(...people.map(person => person.first_ms)), last_ms: Math.max(...people.map(person => person.last_ms)),
  };
}

/** Each coin's row of one side, as far as the wanted people traded it in the last day. */
function today(items: readonly SignalItem[], side: SignalTrade["side"], now: number, wanted: (person: SignalPerson) => boolean): readonly SignalTrade[] {
  return items.flatMap(item => {
    if (!("trade" in item) || item.trade.side !== side) return [];
    const people = item.trade.people.filter(person => person.last_ms > now - NOW_MS && wanted(person));
    return people.length ? [partOf(item.trade, people)] : [];
  });
}

const bySize = (a: SignalTrade, b: SignalTrade) => Number(b.usd ?? 0) - Number(a.usd ?? 0);

/** What devs and launchers sold today, the largest first. */
export function devSales(items: readonly SignalItem[], now: number): readonly SignalTrade[] {
  return today(items, "sell", now, ({ role }) => role !== null).toSorted(bySize);
}

/** The coin most of the people on the page bought today, when several did and its dev is not selling. */
export function crowdBuy(items: readonly SignalItem[], now: number): SignalTrade | null {
  const sold = new Set(devSales(items, now).map(({ coin }) => coin.coin_type));
  return today(items, "buy", now, ({ account }) => account !== null).filter(({ coin, people }) => people.length >= SEVERAL && !sold.has(coin.coin_type))
    .toSorted((a, b) => b.people.length - a.people.length || bySize(a, b))[0] ?? null;
}

/** The list, claims first: money that is already yours comes before a trade. */
export function doNow(claims: readonly ToDo[], sell: ToDo | null, buy: ToDo | null): readonly ToDo[] {
  return [...claims.slice(0, CLAIMS_SHOWN), ...(sell ? [sell] : []), ...(buy ? [buy] : [])];
}

/** The two trades worth a press, as rows of the list. */
export function saleToDo(sale: SignalTrade, held: string | null, price: string | null): ToDo {
  const { coin, people, price_usd, usd } = sale;
  return {
    key: `dev-sale:${coin.coin_type}`, isNew: sale.new, mark: coinMark(coin), name: `${roleOf(people)} sold${usd === null ? "" : ` ${dollars(usd)}`}`,
    detail: held === null ? "You hold it" : `You hold ${held}`, usd: null, change: moveSince(price, price_usd), href: coinPagePath(coin.coin_type), act: { kind: "sell" },
  };
}

export function crowdToDo(buy: SignalTrade, price: string | null, now: number): ToDo {
  const { coin, usd, price_usd, first_ms } = buy;
  return {
    key: `crowd:${coin.coin_type}`, isNew: buy.new, mark: coinMark(coin), name: `${buy.people.length} people bought`,
    detail: line(usd === null ? null : dollars(usd), pastText(first_ms, now)), usd: null, change: moveSince(price, price_usd), href: coinPagePath(coin.coin_type), act: { kind: "buy" },
  };
}

/** "$41", "$41+" when part of it has no price, or nothing while no price is known. */
export const worthText = ({ usd, floor }: Pick<ToDo, "usd" | "floor">) => usd ? `${dollarsText(usd)}${floor ? "+" : ""}` : "";

/** What the claims add up to: "$67", or "$67+" when one of them has no price. */
export function claimTotal(claims: readonly ToDo[]): string {
  return worthText({ usd: claims.reduce((sum, { usd }) => sum + (usd ?? 0), 0), floor: claims.some(({ floor }) => floor) });
}
