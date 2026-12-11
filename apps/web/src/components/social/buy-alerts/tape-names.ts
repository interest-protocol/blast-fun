"use client";

import { useSyncExternalStore } from "react";

import type { SocialFollowingWallets } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import type { TraderProfile } from "@blast/core/modules/social/contracts/trader-profiles.ts";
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
 * Two fills, one map:
 *
 *   - the followed-wallets read (`TapeNames.tsx`), which costs nothing extra and lands before any
 *     trade, so somebody the viewer follows is named on their very first fill;
 *   - one read per unknown wallet the tape shows (`trader-name-read.ts`), whose URL is the same in
 *     every tab and whose answer is shared at the edge.
 *
 * So a wallet new to the tab can show its address for a moment and be named from then on. Every
 * answer lapses after `ANSWER_TTL_MS`, which is how an account going private, or a wallet linking to
 * one, reaches a tab that is already open; it is the same window the coin page's list can be wrong
 * for, and the lapsed name leaves the map rather than waiting for the next read.
 */
export type TapeName = Readonly<{ callsign: string; avatar: string | null; tone: AvatarTone }>;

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
/** Wallets remembered from reads. A tab's tape turns over; the oldest answers go first. */
const LOOKED_CAP = 200;
/** A wallet the tape showed this long ago is no longer worth asking about: its fill has left. */
const WANT_TTL_MS = 60_000;
/** And no more of them than a busy minute can hold, whoever is asking and whatever answers. */
const WANT_CAP = 32;

const NOBODY: ReadonlyMap<string, TapeName> = new Map();
const listeners = new Set<() => void>();
const wantListeners = new Set<() => void>();

/** Off until the host says otherwise: nothing is named, and nothing is asked. */
let naming = false;
/** Replaced whole by each followed-wallets read; the viewer's own answer, so it wins over a read. */
let followed: ReadonlyMap<string, TapeName> = NOBODY;
/**
 * One entry per wallet read, `name: null` when nothing names it. `atMs` is when it was answered, and
 * `rereading` marks an answer past its window that is still on screen while it is asked again.
 */
const looked = new Map<string, Readonly<{ name: TapeName | null; atMs: number; rereading?: true }>>();
/** Wallets the tape has shown and this map cannot name, with the time each was added. */
const wanted = new Map<string, Readonly<{ atMs: number; askedFor: number }>>();
/** The two fills merged, with a new identity on every change, so React redraws what shows a name. */
let shown: ReadonlyMap<string, TapeName> = NOBODY;
/**
 * The last trade asked about while the switch was off, so turning it on names the trader already on
 * screen rather than waiting for the next fill. One slot: it is only ever the latest fill, and on a
 * quiet tape that fill can sit there for minutes.
 */
let offered: Readonly<{ wallet: string; atMs: number }> | null = null;

function nameOf(callsign: string, avatar: string | null): TapeName {
  // A tint of their own, from the callsign: the phone draws no ball at all without one, and a person
  // with no picture would be a bare name (`PhoneTicker`). The desktop pill already tints by name.
  return { callsign, avatar, tone: buyerTone(callsign) };
}

/**
 * The map as the two fills now stand. `followed` is the viewer's own read, so it wins. With the
 * switch off the tape names nobody: what this tab has already learnt stays in memory, so turning the
 * switch back on costs no reads, but nothing of it reaches a screen.
 */
function merged(): ReadonlyMap<string, TapeName> {
  if (!naming) return NOBODY;
  const next = new Map<string, TapeName>();
  for (const [wallet, { name }] of looked) if (name) next.set(wallet, name);
  for (const [wallet, name] of followed) next.set(wallet, name);
  return next;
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
  if (same(next, shown)) return;
  shown = next;
  for (const listener of listeners) listener();
}

/** Every answer past the hard ceiling, gone, whether or not the tape ever showed that wallet again. */
function dropStale(nowMs: number): void {
  let gone = false;
  for (const [wallet, { atMs }] of looked) {
    if (nowMs - atMs < ANSWER_CEILING_MS) continue;
    looked.delete(wallet);
    gone = true;
  }
  if (gone) republish();
}

/**
 * Every answer past its window that nothing is asking about again, gone.
 *
 * The tape goes quiet, and the phone keeps the last trade on screen after its eight seconds are up
 * (`use-kept-trade.ts`). Nothing else would then expire that trader's name: no fill arrives to ask
 * about a wallet, and the edge cache behind the read has no say over what a tab is already showing.
 * So the host calls this on its own clock, and a stranger's callsign comes off within the window
 * whether or not anybody trades again — which is what going private has to mean for an open tab.
 *
 * A wallet that *is* being asked about keeps its name until that answer lands or fails
 * (`failTapeName`), so an active trader does not blink once a minute.
 */
export function expireTapeNames(nowMs: number = Date.now()): void {
  // The ceiling too: it used to be applied only where a trade asked about a wallet, so on a tape with
  // nothing arriving an answer could sit past it however long the tab stayed open.
  dropStale(nowMs);
  let gone = false;
  for (const [wallet, { atMs }] of looked) {
    if (nowMs - atMs < ANSWER_TTL_MS || wanted.has(wallet)) continue;
    looked.delete(wallet);
    gone = true;
  }
  if (gone) republish();
}

/**
 * Whether the tape names anybody at all: the device's "Show trader names" switch. Turning it off
 * takes every name off the tape at once, learnt ones included, not only the ones still to be read.
 */
export function setTapeNamesEnabled(on: boolean, nowMs: number = Date.now()): void {
  if (naming === on) return;
  naming = on;
  if (!on) wanted.clear();
  // Turning it back on must not bring a lapsed name with it. Expiry is stopped while the switch is
  // off, so what this tab remembers may be a trader who has gone private since; age it before it is
  // published, or a viewer flicking the switch would restore the old callsign until the next tick.
  else expireTapeNames(nowMs);
  republish();
  // And ask who the trader on screen is, which nothing else will: the tape asks when a fill arrives,
  // and on a quiet tape the next fill may be minutes away or never.
  if (on && offered) {
    const { wallet, atMs } = offered;
    offered = null;
    wantTapeName(wallet, atMs, nowMs);
  }
}

/** The people the viewer follows now, as the read reports them. It replaces whoever was known. */
export function setFollowedNames(people: SocialFollowingWallets["people"]): void {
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
  offered = null;
  followed = NOBODY;
  naming = false;
  republish();
}

/**
 * A wallet the tape is showing. Nothing happens when this map already names it and that answer still
 * stands. Past its window the wallet is asked again, and its name holds the screen until the answer
 * lands; past the ceiling above it is dropped outright.
 */
export function wantTapeName(wallet: string, atMs: number, nowMs: number = Date.now()): void {
  if (!naming) {
    offered = { wallet, atMs };
    return;
  }
  dropStale(nowMs);
  if (followed.has(wallet) || wanted.has(wallet)) return;
  const answer = looked.get(wallet);
  // Still inside its window: nothing to ask. Past it: ask again, and keep whatever it says meanwhile.
  if (answer) {
    if (nowMs - answer.atMs < ANSWER_TTL_MS) return;
    looked.set(wallet, { ...answer, rereading: true });
  }
  // `atMs` is the chain's, as the hint carried it: the same value in every tab, so every tab asks the
  // same URL. The read takes a time ahead of its own clock as now; the want ages by this clock.
  wanted.set(wallet, { atMs, askedFor: nowMs });
  if (wanted.size > WANT_CAP) wanted.delete(wanted.keys().next().value!);
  for (const listener of wantListeners) listener();
}

/**
 * The wallets worth asking about now, oldest ask first, dropping those whose fill is long gone. The
 * caller reports every answer through `learnTapeName`, which clears the ask.
 */
export function tapeNamesWanted(nowMs: number = Date.now()): readonly TraderProfileRequestLike[] {
  for (const [wallet, { askedFor }] of wanted) if (nowMs - askedFor > WANT_TTL_MS) wanted.delete(wallet);
  return [...wanted].sort((a, b) => a[1].askedFor - b[1].askedFor).map(([address, { atMs }]) => ({ address, timestampMs: atMs }));
}

type TraderProfileRequestLike = Readonly<{ address: string; timestampMs: number }>;

/**
 * What one wallet's read answered: a profile names it, `null` says nothing does. Both are remembered,
 * so an unnamed wallet is not asked about again on its next fill.
 */
export function learnTapeName(wallet: string, profile: TraderProfile | null, nowMs: number = Date.now()): void {
  wanted.delete(wallet);
  looked.delete(wallet);
  looked.set(wallet, { name: profile ? nameOf(profile.callsign, profile.avatarUrl) : null, atMs: nowMs });
  while (looked.size > LOOKED_CAP) looked.delete(looked.keys().next().value!);
  republish();
}

/** A wallet whose read was refused outright: remembered as unnamed, so nothing asks again this window. */
export function refuseTapeName(wallet: string, nowMs: number = Date.now()): void {
  learnTapeName(wallet, null, nowMs);
}

/**
 * A wallet whose re-read failed. A name holding the screen past its window goes now: it was kept only
 * to spare a blink while the answer was on its way, and an answer that never comes is not a reason to
 * keep showing somebody who may have gone private. The ask stands, so a later turn tries again.
 */
export function failTapeName(wallet: string): void {
  const answer = looked.get(wallet);
  if (!answer?.rereading) return;
  looked.delete(wallet);
  republish();
}

/** The people known by wallet at this moment. The hook below is how a component should read them. */
export function tapeNamesNow(): ReadonlyMap<string, TapeName> {
  return shown;
}

/** Tests: the notification the hook is built on, without React. */
export function subscribeTapeNames(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/**
 * Told when a wallet the tape is showing has no name, so its read goes out while that fill is still
 * on screen rather than on the next turn of a timer.
 */
export function subscribeTapeNameWants(listener: () => void): () => void {
  wantListeners.add(listener);
  return () => void wantListeners.delete(listener);
}

/** The people known by wallet now; it changes as the reads land. */
export function useTapeNames(): ReadonlyMap<string, TapeName> {
  return useSyncExternalStore(subscribeTapeNames, tapeNamesNow, () => NOBODY);
}
