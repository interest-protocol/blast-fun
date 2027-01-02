"use client";

import { useSyncExternalStore } from "react";

import type { SellReturn, TraderProfile, TradeTraderWithReturn } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { buyerTone, type AvatarTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";

/**
 * Who the tape's trades are by, as names and faces against a wallet address.
 *
 * A trade reaches the browser as a wallet and nothing else, so the tape has to say who that wallet is.
 * Every public Blast account is named here, not only the people the viewer follows: the same person
 * reads the same to everyone, as they do in the coin page's trade list, and a trader with no public
 * account keeps their short address.
 *
 * The name is the `callsign`, so one person is one label however the viewer knows them. Elsewhere —
 * the feed, a presale's backers, a profile — a person leads with their display name (`personName`);
 * a tape row is a glance at who is trading, where the handle everybody knows them by beats a name
 * they chose this morning, and it is what the coin page's rows have always shown.
 *
 * One read per fill the tape shows (`trader-name-read.ts`) says who made *that trade*, by the trade's
 * own id, whose URL is the same in every tab and whose answer is shared at the edge. Who the viewer
 * follows never names a trade: that list says who a wallet belongs to now, and may be minutes old.
 *
 * The read is by trade and not by wallet because the naming rule is applied at the trade's own time:
 * one wallet can be nobody for a fill made a moment before its account began sharing and itself for
 * the next, so an answer belongs to the fill that asked for it and settles no other. It also keeps
 * every wallet address out of a URL, which no social route's path carries.
 *
 * So a fill new to the tab can show a short address for a moment and be named from then on. Every
 * answer lapses after `ANSWER_TTL_MS`, which is how an account going private, or a wallet linking to
 * one, reaches a tab that is already open; it is the same window the coin page's list can be wrong
 * for, and the lapsed name leaves the map rather than waiting for the next read.
 */
export type TapeName = Readonly<{ callsign: string; avatar: string | null; tone: AvatarTone }>;

/**
 * Who the tape can name, by the fill they made.
 *
 * `naming` is the device's switch, published with the names rather than read separately, so anything
 * holding a name can tell the difference between "nobody is named" and "names are off". A pinned or
 * snapshotted name has to go when the switch does, and an empty map alone does not say which it is.
 *
 * `nobody`: the fills whose own answer names nobody. It is news over a name another read brought.
 */
export type TapeNames = Readonly<{ trades: ReadonlyMap<string, TapeName>; nobody?: ReadonlySet<string>; returns?: ReadonlyMap<string, SellReturn>; naming: boolean }>;

/**
 * How long a name stands after the server last said it. A name shown to every viewer must drop soon
 * after its account goes private, so nothing extends this: not a read on its way, not one that failed.
 * A minute, less the two seconds that dates written in whole seconds can hide.
 */
export const ANSWER_TTL_MS = 58_000;
/** The fill on screen is asked about again this long before its name lapses, so a name that is still true never blinks. */
const RENEW_BEFORE_MS = 5_000;
/** Trades remembered from reads. A tab's tape turns over; the oldest answers go first. */
const LOOKED_CAP = 200;
/** A fill the tape showed this long ago is no longer worth asking about: it has left the screen. */
export const WANT_TTL_MS = 60_000;
/** And no more of them than a busy minute can hold, whoever is asking and whatever answers. */
const WANT_CAP = 32;

const NOBODY: ReadonlyMap<string, TapeName> = new Map();
const NO_NAMES: TapeNames = { trades: NOBODY, naming: false };
const listeners = new Set<() => void>();
const wantListeners = new Set<() => void>();

/** The fill on screen now, whose name `expireTapeNames` renews. */
type TapeFill = Readonly<{ tradeId: string; actor: string; withReturn: boolean }>;
let held: TapeFill | null = null;
/** The held fill, while it is asked about again. */
let renewing: string | null = null;

/** Off until the host says otherwise: nothing is named, and nothing is asked. */
let naming = false;
/** One entry per trade read, `name: null` when nothing names its trader, or (`refused`) when nobody said. `atMs` is when the server said so, on this device's clock. */
const looked = new Map<string, Readonly<{ name: TapeName | null; refused?: true; sellReturn?: SellReturn; atMs: number }>>();
/**
 * Trades an answer named nobody on, with the time this tab heard it. When the server said a thing is only known to within
 * how old the answer may be, and a name is dated as old as it can be (`atMs`), so only one surely said since stands over this.
 */
const unnamed = new Map<string, number>();
/** Trades the tape has shown and nothing can name, with the time each was asked about. */
const wanted = new Map<string, Readonly<{ askedFor: number; withReturn: boolean }>>();
/**
 * Fills the reader did not have yet, so their ask stands for one more turn. Bounded like the rest: a
 * fill that misses twice is settled, so this can only ever hold the fills of one turn's worth of asks.
 */
const missed = new Set<string>();
/** The names, with a new identity on every change, so React redraws what shows one. */
let shown: TapeNames = NO_NAMES;
/**
 * The last fill seen while the switch was off, so turning it on names the trader already on screen
 * rather than waiting for the next fill. One slot: it is only ever the latest fill, and on a quiet
 * tape that fill can sit there for minutes.
 */
let offered: TapeFill | null = null;

function nameOf(callsign: string, avatar: string | null): TapeName {
  // A tint of their own, from the callsign: the phone draws no ball at all without one, and a person
  // with no picture would be a bare name (`PhoneTicker`). The desktop pill already tints by name.
  return { callsign, avatar, tone: buyerTone(callsign) };
}

/**
 * The names as they now stand. With the switch off the tape names nobody: what this tab has learnt
 * stays in memory, so turning it back on costs no reads, but nothing of it reaches a screen.
 */
function merged(): TapeNames {
  if (!naming) return NO_NAMES;
  const trades = new Map<string, TapeName>();
  const nobody = new Set(unnamed.keys());
  const returns = new Map<string, SellReturn>();
  for (const [tradeId, { name, refused, sellReturn, atMs }] of looked) {
    if (name && (unnamed.get(tradeId) ?? 0) < atMs) {
      trades.set(tradeId, name);
      nobody.delete(tradeId);
    } else if (!refused) nobody.add(tradeId);
    if (sellReturn) returns.set(tradeId, sellReturn);
  }
  return { trades, nobody, returns, naming: true };
}

/** True when both maps hold the same people, so a read that changes nothing redraws nothing. */
function same(a: ReadonlyMap<string, TapeName>, b: ReadonlyMap<string, TapeName>) {
  if (a.size !== b.size) return false;
  for (const [wallet, person] of a) {
    const other = b.get(wallet);
    if (!other || other.callsign !== person.callsign || other.avatar !== person.avatar || other.tone !== person.tone) return false;
  }
  return true;
}

function republish() {
  const next = merged();
  const sameReturns = next.returns?.size === shown.returns?.size &&
    (!next.returns || [...next.returns].every(([id, value]) => shown.returns?.get(id) === value));
  const sameNobody = next.nobody?.size === shown.nobody?.size && (!next.nobody || [...next.nobody].every((id) => shown.nobody?.has(id)));
  if (sameReturns && sameNobody && next.naming === shown.naming && same(next.trades, shown.trades)) return;
  shown = next;
  for (const listener of listeners) listener();
}

/**
 * Every answer past its window, gone, and the fill on screen asked about again shortly before its own is.
 *
 * The tape goes quiet, and the phone keeps the last trade on screen after its eight seconds are up
 * (`use-kept-trade.ts`). Nothing else would then expire that trader's name: no fill arrives to ask
 * about a fill, and the edge cache behind the read has no say over what a tab is already showing.
 * So the host calls this on its own clock, and as a tab comes back to the front, before it draws.
 */
export function expireTapeNames(nowMs: number = Date.now()): void {
  let gone = false;
  for (const [tradeId, { atMs }] of looked) {
    if (nowMs - atMs < ANSWER_TTL_MS) continue;
    looked.delete(tradeId);
    gone = true;
  }
  if (naming && held && !wanted.has(held.tradeId)) {
    wantTapeName(held.tradeId, held.actor, nowMs, held.withReturn);
    if (wanted.has(held.tradeId)) renewing = held.tradeId;
  }
  if (gone) republish();
}

/**
 * The one fill the tape is showing, so its name can be renewed while it is up rather than expiring
 * under the trader's eyes. `null` when the tape shows no fill. Only one is held: the tape shows one.
 * A fill let go is not asked about again.
 */
export function holdTapeName(tradeId: string | null, actor: string | null = null, withReturn = false): void {
  held = tradeId !== null && actor !== null ? { tradeId, actor, withReturn } : null;
  if (renewing !== null && renewing !== held?.tradeId) dropWant(renewing);
}

/**
 * Whether the tape names anybody at all: the device's "Show trader names" switch. Turning it off
 * takes every name off the tape at once, learnt ones included, not only the ones still to be read.
 */
export function setTapeNamesEnabled(on: boolean, nowMs: number = Date.now()): void {
  if (naming === on) return;
  naming = on;
  // `held` survives this. It is the board's fact about which fill is on screen, not a name, and the
  // board is what lets it go when the fill does. Clearing it here left nothing to restore it -- the
  // board's effect watches the fill, not the switch -- so a viewer who flicked the switch off and on
  // had the fill in front of them go back to a short address and stay there.
  if (!on) {
    wanted.clear();
    missed.clear();
    renewing = null;
  }
  // Expiry is stopped while the switch is off, so what this tab remembers may be a trader who has gone
  // private since: it is aged before it is published.
  else expireTapeNames(nowMs);
  republish();
  // And ask who the trader on screen is, which nothing else will: the tape asks when a fill arrives,
  // and on a quiet tape the next fill may be minutes away or never.
  // The one on screen, or the last that arrived while the switch was off. A fresh answer
  // makes this a no-op, so the common flick costs nothing.
  const ask = held ?? offered;
  if (on && ask) {
    offered = null;
    wantTapeName(ask.tradeId, ask.actor, nowMs, ask.withReturn);
  }
}

/** Tests: everything, as a fresh tab would have it. */
export function forgetTapeNames(): void {
  looked.clear();
  unnamed.clear();
  wanted.clear();
  missed.clear();
  offered = null;
  held = null;
  renewing = null;
  naming = false;
  republish();
}

/**
 * A fill the tape is showing, by its trade id and the wallet that made it. Nothing happens while that
 * fill's answer stands with time left.
 */
export function wantTapeName(tradeId: string, actor: string, nowMs: number = Date.now(), withReturn = false): void {
  if (!naming) {
    offered = { tradeId, actor, withReturn };
    return;
  }
  const answer = looked.get(tradeId);
  if (wanted.has(tradeId) || (answer && nowMs - answer.atMs < ANSWER_TTL_MS - RENEW_BEFORE_MS)) return;
  // The trade's id, as the hint carried it: the same value in every tab, so every tab asks the same
  // URL. The trade carries its own time, so there is no clock here for anyone to disagree about.
  wanted.set(tradeId, { askedFor: nowMs, withReturn });
  if (wanted.size > WANT_CAP) dropWant(wanted.keys().next().value!);
  for (const listener of wantListeners) listener();
}

export function wantsSellReturn(tradeId: string): boolean {
  return wanted.get(tradeId)?.withReturn === true;
}

/**
 * The trades worth asking about now, oldest ask first, dropping those whose fill is long gone. The
 * caller reports every answer through `learnTapeName`, which clears the ask.
 */
export function tapeNamesWanted(nowMs: number = Date.now()): readonly string[] {
  // The fill on screen keeps its ask however long it has been queued. The backoff lives in the reader, so
  // that costs one read per hold-off, not a spin.
  for (const [tradeId, { askedFor }] of wanted) {
    if (nowMs - askedFor > WANT_TTL_MS && tradeId !== held?.tradeId) dropWant(tradeId);
  }
  // Newest first, and the fill on screen ahead of all of them. The tape shows one fill at a time, so
  // oldest-first spent a busy tab's whole allowance on fills that had already scrolled away and read
  // the one the trader was looking at last -- the only one whose name anybody would have seen.
  return [...wanted]
    .sort((a, b) => b[1].askedFor - a[1].askedFor)
    .map(([tradeId]) => tradeId)
    .sort((a, b) => Number(b === held?.tradeId) - Number(a === held?.tradeId));
}

/**
 * What one trade's read answered: a profile names its trader, `null` says nothing does. Both are
 * remembered, so an unnamed fill is not asked about again while it is on screen. `atMs`: when the server
 * said it, at the earliest, so an answer that comes late never replaces a newer one. `heardAtMs`: when it came.
 */
export function learnTapeName(tradeId: string, answer: TraderProfile | TradeTraderWithReturn | null, atMs: number = Date.now(), heardAtMs = atMs): void {
  const { profile, sellReturn } = answer && "profile" in answer ? answer : { profile: answer, sellReturn: undefined };
  if (!profile) nameNobody(tradeId, heardAtMs);
  // What a sale made somebody stands beside their name only while they show their portfolio.
  const shown = profile && !profile.sharesPortfolio ? undefined : sellReturn;
  remember(tradeId, { name: profile ? nameOf(profile.callsign, profile.avatarUrl) : null, sellReturn: shown, atMs });
}

/**
 * Who a list of trades named, said at `atMs` at the earliest and heard at `heardAtMs`. A trade it names nobody on loses its
 * name wherever it shows, until an answer that was surely given later names somebody.
 */
export function learnListed(trades: readonly Readonly<{ id: string; named: boolean }>[], atMs: number, heardAtMs = atMs): void {
  for (const { id, named } of trades) {
    if (!named) nameNobody(id, heardAtMs);
    else if ((unnamed.get(id) ?? atMs) < atMs) unnamed.delete(id);
  }
  republish();
}

function nameNobody(tradeId: string, heardAtMs: number): void {
  // Every name from before one that old has lapsed by now.
  for (const [id, heardAt] of unnamed) if (heardAtMs - heardAt >= ANSWER_TTL_MS) unnamed.delete(id);
  unnamed.set(tradeId, heardAtMs);
}

function remember(tradeId: string, answer: Parameters<(typeof looked)["set"]>[1]): void {
  dropWant(tradeId);
  if ((looked.get(tradeId)?.atMs ?? 0) > answer.atMs) return republish();
  looked.delete(tradeId);
  looked.set(tradeId, answer);
  while (looked.size > LOOKED_CAP) looked.delete(looked.keys().next().value!);
  republish();
}

/** A want and its retry bookkeeping go together: `missed` must never outlive the ask it belongs to. */
function dropWant(tradeId: string): void {
  wanted.delete(tradeId);
  missed.delete(tradeId);
  if (renewing === tradeId) renewing = null;
}

/**
 * A fill the reader does not have yet. `true` when its ask stands and the caller should come back,
 * `false` when it has already had that second turn and should now be settled as unnamed.
 *
 * The answer is never cached, so asking again is the whole remedy: the hint can reach this tab before
 * the replica has the row, and one more turn a few hundred ms later is enough for the usual lag. One
 * retry and no more, because a cursor the reader will never hold — a fill on a coin outside the trade
 * feed's coverage — would otherwise be asked about for as long as it stayed on screen.
 */
export function missTapeName(tradeId: string): boolean {
  if (missed.has(tradeId)) return false;
  if (!wanted.has(tradeId)) return false;
  missed.add(tradeId);
  return true;
}

/** A trade whose read was refused outright: remembered as unnamed, so nothing asks again this window. */
export function refuseTapeName(tradeId: string, nowMs: number = Date.now()): void {
  remember(tradeId, { name: null, refused: true, atMs: nowMs });
}

/** Who can be named at this moment. The hook below is how a component should read them. */
export function tapeNamesNow(): TapeNames {
  return shown;
}

/** Tests: the notification the hook is built on, without React. */
export function subscribeTapeNames(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Told when a fill the tape is showing has no name, so its read goes out while that fill is still on
 * screen rather than on the next turn of a timer.
 */
export function subscribeTapeNameWants(listener: () => void): () => void {
  wantListeners.add(listener);
  return () => void wantListeners.delete(listener);
}

/** Who can be named now; it changes as the reads land. */
export function useTapeNames(): TapeNames {
  return useSyncExternalStore(subscribeTapeNames, tapeNamesNow, () => NO_NAMES);
}
