"use client";

import { useSyncExternalStore } from "react";

import type { SocialFollowingWallets } from "@blast/core/modules/social/contracts/buy-alerts.ts";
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
 * Two fills, kept apart because they answer different questions:
 *
 *   - `people`, from the followed-wallets read (`TapeNames.tsx`): who the viewer follows, by wallet.
 *     It costs nothing extra and lands before any trade, so somebody they follow is named on their
 *     very first fill, and it holds for any trade of theirs.
 *   - `trades`, one read per fill the tape shows (`trader-name-read.ts`): who made *that trade*, by
 *     the trade's own id, whose URL is the same in every tab and whose answer is shared at the edge.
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

/** Who the tape can name: by the fill they made, and by the wallet the viewer follows them at. */
/**
 * `naming` is the device's switch, published with the names rather than read separately, so anything
 * holding a name can tell the difference between "nobody is named" and "names are off". A pinned or
 * snapshotted name has to go when the switch does, and an empty map alone does not say which it is.
 */
export type TapeNames = Readonly<{ trades: ReadonlyMap<string, TapeName>; people: ReadonlyMap<string, TapeName>; returns?: ReadonlyMap<string, SellReturn>; naming: boolean }>;

/**
 * How long an answer stands before it is read again. A name shown to every viewer must drop soon
 * after its account goes private, and the read behind it is cached 10 s at the edge, so asking again
 * is cheap. It stays on screen while that re-read is in flight: an active trader's wallet comes round
 * every few seconds, and blanking their callsign back to an address once a minute would be a blink
 * for nothing. It goes the moment the re-read says nobody, or fails.
 */
export const ANSWER_TTL_MS = 60_000;
/**
 * And a hard ceiling. A wallet that stops trading is never read again, so without this its name would
 * sit in the map for as long as the tab is open; past this it is gone whether or not anybody asked.
 */
export const ANSWER_CEILING_MS = 5 * 60_000;
/** Trades remembered from reads. A tab's tape turns over; the oldest answers go first. */
const LOOKED_CAP = 200;
/** A fill the tape showed this long ago is no longer worth asking about: it has left the screen. */
export const WANT_TTL_MS = 60_000;
/** And no more of them than a busy minute can hold, whoever is asking and whatever answers. */
const WANT_CAP = 32;

const NOBODY: ReadonlyMap<string, TapeName> = new Map();
const NO_NAMES: TapeNames = { trades: NOBODY, people: NOBODY, naming: false };
const listeners = new Set<() => void>();
const wantListeners = new Set<() => void>();

/** The fill on screen now, renewed in place by `expireTapeNames` rather than dropped. */
type TapeFill = Readonly<{ tradeId: string; actor: string; withReturn: boolean }>;
let held: TapeFill | null = null;

/** Off until the host says otherwise: nothing is named, and nothing is asked. */
let naming = false;
/** Replaced whole by each followed-wallets read; the viewer's own answer, so it wins over a read. */
let followed: ReadonlyMap<string, TapeName> = NOBODY;
/**
 * One entry per trade read, `name: null` when nothing names its trader. `atMs` is when it was
 * answered, and `rereading` marks an answer past its window still on screen while it is asked again.
 */
const looked = new Map<string, Readonly<{ name: TapeName | null; sellReturn?: SellReturn; atMs: number; rereading?: true }>>();
/** Trades the tape has shown and nothing can name, with the time each was asked about. */
const wanted = new Map<string, Readonly<{ askedFor: number; withReturn: boolean }>>();
/**
 * Fills the reader did not have yet, so their ask stands for one more turn. Bounded like the rest: a
 * fill that misses twice is settled, so this can only ever hold the fills of one turn's worth of asks.
 */
const missed = new Set<string>();
/** The two fills, with a new identity on every change, so React redraws what shows a name. */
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
 * The two fills as they now stand. A fill's own answer is the exact one, so a row prefers it and
 * falls back to the followed people (`phone-home-model.ts`). With the switch off the tape names
 * nobody: what this tab has learnt stays in memory, so turning it back on costs no reads, but
 * nothing of it reaches a screen.
 */
function merged(): TapeNames {
  if (!naming) return NO_NAMES;
  const trades = new Map<string, TapeName>();
  const returns = new Map<string, SellReturn>();
  for (const [tradeId, { name, sellReturn }] of looked) {
    if (name) trades.set(tradeId, name);
    if (sellReturn) returns.set(tradeId, sellReturn);
  }
  return { trades, people: followed, returns, naming: true };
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
  if (sameReturns && next.naming === shown.naming && same(next.trades, shown.trades) && same(next.people, shown.people)) return;
  shown = next;
  for (const listener of listeners) listener();
}

/** Every answer past the hard ceiling, gone, whether or not the tape ever showed that fill again. */
function dropStale(nowMs: number): void {
  let gone = false;
  for (const [tradeId, { atMs }] of looked) {
    if (nowMs - atMs < ANSWER_CEILING_MS) continue;
    looked.delete(tradeId);
    gone = true;
  }
  if (gone) republish();
}

/**
 * Every answer past its window that nothing is asking about again, gone.
 *
 * The tape goes quiet, and the phone keeps the last trade on screen after its eight seconds are up
 * (`use-kept-trade.ts`). Nothing else would then expire that trader's name: no fill arrives to ask
 * about a fill, and the edge cache behind the read has no say over what a tab is already showing.
 * So the host calls this on its own clock, and a stranger's callsign comes off within the window
 * whether or not anybody trades again — which is what going private has to mean for an open tab.
 *
 * A fill that *is* being asked about keeps its name until that answer lands or fails
 * (`failTapeName`), so an active trader does not blink once a minute.
 */
export function expireTapeNames(nowMs: number = Date.now(), renewHeld = true): void {
  // The ceiling too: it used to be applied only where a new fill asked about one, so on a tape with
  // nothing arriving an answer could sit past it however long the tab stayed open.
  dropStale(nowMs);
  let gone = false;
  for (const [tradeId, { atMs }] of looked) {
    if (nowMs - atMs < ANSWER_TTL_MS || wanted.has(tradeId)) continue;
    // The fill the trader is still looking at gets asked again instead of blanked. The phone keeps
    // the last fill on screen long after its pill's 8 s, so deleting here took the callsign off a row
    // being read and left a short address until the next trade arrived. An interval in the board used
    // to re-ask, but it ran on the fill's clock while the answer lapses on its own, which is 0.3-2 s
    // later, so every tick fell inside the window and did nothing. Here there is only one clock.
    if (renewHeld && held !== null && held.tradeId === tradeId && naming) {
      wantTapeName(tradeId, held.actor, nowMs, held.withReturn);
      continue;
    }
    looked.delete(tradeId);
    gone = true;
  }
  if (gone) republish();
}

/**
 * The one fill the tape is showing, so its name can be renewed while it is up rather than expiring
 * under the trader's eyes. `null` when the tape shows no fill. Only one is held: the tape shows one.
 * A fill let go while its lapsed name was being renewed is not asked about any more, and the name goes with it.
 */
export function holdTapeName(tradeId: string | null, actor: string | null = null, withReturn = false): void {
  const before = held?.tradeId;
  held = tradeId !== null && actor !== null ? { tradeId, actor, withReturn } : null;
  if (before === undefined || before === held?.tradeId || !looked.get(before)?.rereading) return;
  dropWant(before);
  looked.delete(before);
  republish();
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
  }
  // Turning it back on must not bring a lapsed name with it. Expiry is stopped while the switch is
  // off, so what this tab remembers may be a trader who has gone private since; age it before it is
  // published, or a viewer flicking the switch would restore the old callsign until the next tick.
  // Without the renewal: a renewal keeps the old name up while it re-reads, which is right when an
  // answer lapses under a fill nobody touched, because that name is a minute old at most. The switch
  // is different -- expiry is stopped while it is off, so what this tab remembers may be minutes old
  // and the trader may have gone private in between. A viewer flicking it on gets the address until
  // the read lands, which is the stricter way round and what the ask below is for.
  else expireTapeNames(nowMs, false);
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

/** The people the viewer follows now, as the read reports them. It replaces whoever was known. */
export function setFollowedNames(people: NonNullable<SocialFollowingWallets["people"]>): void {
  followed = new Map(people.map(({ wallet, actor }) => [wallet, nameOf(actor.callsign, actor.avatar_url)]));
  republish();
}

/**
 * Somebody the viewer just unfollowed, by callsign: their name leaves the followed fill with the tap,
 * not when the next read answers. Unfollowing is not a privacy change, so a public account they also
 * reach by its own read stays named, exactly as it is for every other viewer.
 */
export function forgetFollowedName(callsign: string): void {
  const next = new Map<string, TapeName>();
  for (const [wallet, person] of followed) if (person.callsign !== callsign) next.set(wallet, person);
  if (next.size === followed.size) return;
  followed = next;
  republish();
}

/**
 * Nobody followed: signing out, or switching account. A looked-up name is not the viewer's and is the
 * same for whoever signs in next, so it stays; its own window decides when it lapses.
 */
export function forgetFollowedNames(): void {
  if (followed.size === 0) return;
  followed = NOBODY;
  republish();
}

/** Tests: everything, as a fresh tab would have it. */
export function forgetTapeNames(): void {
  looked.clear();
  wanted.clear();
  missed.clear();
  offered = null;
  held = null;
  followed = NOBODY;
  naming = false;
  republish();
}

/**
 * A fill the tape is showing, by its trade id and the wallet that made it. Nothing happens when that
 * fill's answer still stands, or a follow names the trader. A curve sell needs its own read even
 * for a followed trader because a wallet cannot tell us a fill's return. Past its window the
 * name holds the screen until the answer lands; past the ceiling above it is dropped outright.
 */
export function wantTapeName(tradeId: string, actor: string, nowMs: number = Date.now(), withReturn = false): void {
  if (!naming) {
    offered = { tradeId, actor, withReturn };
    return;
  }
  dropStale(nowMs);
  if ((!withReturn && followed.has(actor)) || wanted.has(tradeId)) return;
  const answer = looked.get(tradeId);
  // Still inside its window: nothing to ask. Past it: ask again, and keep whatever it says meanwhile.
  if (answer) {
    if (nowMs - answer.atMs < ANSWER_TTL_MS) return;
    looked.set(tradeId, { ...answer, rereading: true });
  }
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
  // The fill on screen keeps its ask however long it has been queued. A failed renewal takes the
  // learnt answer away (`failTapeName`) and leaves only the ask, so dropping it here stranded the
  // fill in neither map: `expireTapeNames` walks the answers, found nothing, and a quiet tape sat on
  // a short address until the next trade or a reload. The backoff lives in the reader, so keeping the
  // ask costs one read per hold-off, not a spin.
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
 * remembered, so an unnamed fill is not asked about again while it is on screen.
 */
export function learnTapeName(tradeId: string, answer: TraderProfile | TradeTraderWithReturn | null, nowMs: number = Date.now()): void {
  const { profile, sellReturn } = answer && "profile" in answer ? answer : { profile: answer, sellReturn: undefined };
  dropWant(tradeId);
  looked.delete(tradeId);
  looked.set(tradeId, { name: profile ? nameOf(profile.callsign, profile.avatarUrl) : null, sellReturn, atMs: nowMs });
  while (looked.size > LOOKED_CAP) looked.delete(looked.keys().next().value!);
  republish();
}

/** A want and its retry bookkeeping go together: `missed` must never outlive the ask it belongs to. */
function dropWant(tradeId: string): void {
  wanted.delete(tradeId);
  missed.delete(tradeId);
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
  learnTapeName(tradeId, null, nowMs);
}

/**
 * A trade whose re-read failed. A name holding the screen past its window goes now: it was kept only
 * to spare a blink while the answer was on its way, and an answer that never comes is not a reason to
 * keep showing somebody who may have gone private. The ask stands, so a later turn tries again.
 */
export function failTapeName(tradeId: string): void {
  const answer = looked.get(tradeId);
  if (!answer?.rereading) return;
  looked.delete(tradeId);
  republish();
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
