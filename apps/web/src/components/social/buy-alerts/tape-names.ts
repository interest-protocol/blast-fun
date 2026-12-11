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
 * account keeps their short address. The name is the callsign, so one person is one label however the
 * viewer knows them.
 *
 * Two fills, one map:
 *
 *   - the followed-wallets read (`TapeNames.tsx`), which costs nothing extra and lands before any
 *     trade, so somebody the viewer follows is named on their very first fill;
 *   - `/api/social/home/trader-profiles` for a wallet the tape shows and this map does not know,
 *     asked on the same slow cadence the coin page's list uses.
 *
 * So a wallet new to the tab can show its address for one fill and be named from then on. A name is
 * re-asked within `NAME_TTL_MS` and an unnamed wallet within `UNNAMED_TTL_MS`, which is how going
 * private, or linking a wallet to an account, reaches a tab that is already open.
 */
export type TapeName = Readonly<{ callsign: string; name: string; avatar: string | null; tone: AvatarTone }>;

/** A name is good for ten minutes, an "unnamed" answer for two: the second changes more often. */
export const NAME_TTL_MS = 10 * 60_000;
export const UNNAMED_TTL_MS = 2 * 60_000;
/** The lookup's own cap (`RECENT_TRADES_LIMIT`) is four wallets a call; one call per cadence. */
export const LOOKUP_BATCH = 4;
/** Wallets remembered from lookups. A tab's tape turns over; the oldest answers go first. */
const LOOKED_CAP = 200;
/** A wallet the tape showed this long ago is no longer worth asking about: its fill has left. */
const WANT_TTL_MS = 60_000;

const NOBODY: ReadonlyMap<string, TapeName> = new Map();
const listeners = new Set<() => void>();
const wantListeners = new Set<() => void>();

/** Replaced whole by each followed-wallets read; the viewer's own answer, so it wins over a lookup. */
let followed: ReadonlyMap<string, TapeName> = NOBODY;
/** One entry per wallet asked about, `name: null` when nothing names it. `atMs` is when it was read. */
const looked = new Map<string, Readonly<{ name: TapeName | null; atMs: number }>>();
/** Wallets the tape has shown and this map cannot name, with the time of the fill that wants a name. */
const wanted = new Map<string, number>();
/** The two fills merged, with a new identity on every change, so React redraws what shows a name. */
let shown: ReadonlyMap<string, TapeName> = NOBODY;

function nameOf(callsign: string, avatar: string | null): TapeName {
  // A tint of their own, from the callsign: the phone draws no ball at all without one, and a person
  // with no picture would be a bare name (`PhoneTicker`). The desktop pill already tints by name.
  return { callsign, name: callsign, avatar, tone: buyerTone(callsign) };
}

/** The map as the two fills now stand. A fresh lookup answer beats a stale one; `followed` beats both. */
function merged(nowMs: number): ReadonlyMap<string, TapeName> {
  const next = new Map<string, TapeName>();
  for (const [wallet, { name, atMs }] of looked) if (name && nowMs - atMs < NAME_TTL_MS) next.set(wallet, name);
  for (const [wallet, name] of followed) next.set(wallet, name);
  return next;
}

/** True when both maps hold the same people, so a read that changes nothing redraws nothing. */
function same(a: ReadonlyMap<string, TapeName>, b: ReadonlyMap<string, TapeName>) {
  if (a.size !== b.size) return false;
  for (const [wallet, person] of a) {
    const other = b.get(wallet);
    if (!other || other.callsign !== person.callsign || other.name !== person.name || other.avatar !== person.avatar || other.tone !== person.tone) return false;
  }
  return true;
}

function republish(nowMs: number) {
  const next = merged(nowMs);
  if (same(next, shown)) return;
  shown = next;
  for (const listener of listeners) listener();
}

/** The people the viewer follows now, as the read reports them. It replaces whoever was known. */
export function setFollowedNames(people: SocialFollowingWallets["people"], nowMs: number = Date.now()): void {
  followed = new Map(people.map(({ wallet, actor }) => [wallet, nameOf(actor.callsign, actor.avatar_url)]));
  republish(nowMs);
}

/**
 * Somebody the viewer just unfollowed, by callsign: their name leaves the followed fill with the tap,
 * not when the next read answers. Unfollowing is not a privacy change, so a public account they also
 * reach by lookup stays named, exactly as it is for every other viewer.
 */
export function forgetFollowedName(callsign: string, nowMs: number = Date.now()): void {
  const next = new Map<string, TapeName>();
  for (const [wallet, person] of followed) if (person.callsign !== callsign) next.set(wallet, person);
  if (next.size === followed.size) return;
  followed = next;
  republish(nowMs);
}

/** Nobody followed: signing out, or switching account. Public names are not the viewer's, so they stay. */
export function forgetFollowedNames(nowMs: number = Date.now()): void {
  if (followed.size === 0) return;
  followed = NOBODY;
  republish(nowMs);
}

/** Tests and account switches: drop every looked-up answer as well, so nothing survives the change. */
export function forgetTapeNames(nowMs: number = Date.now()): void {
  looked.clear();
  wanted.clear();
  followed = NOBODY;
  shown = NOBODY;
  republish(nowMs);
}

/**
 * A wallet the tape is showing. Nothing happens when this map already names it, or when its last
 * answer is still good; otherwise the next lookup asks about it.
 */
export function wantTapeName(wallet: string, atMs: number, nowMs: number = Date.now()): void {
  if (followed.has(wallet)) return;
  const answer = looked.get(wallet);
  if (answer && nowMs - answer.atMs < (answer.name ? NAME_TTL_MS : UNNAMED_TTL_MS)) return;
  if (wanted.has(wallet)) return;
  // Never ahead of now: the lookup refuses a trade time in its own future, and a hint carries the
  // chain's time against this clock. Naming at `now` is the same answer for a fill this recent.
  wanted.set(wallet, Math.min(atMs, nowMs));
  for (const listener of wantListeners) listener();
}

/**
 * Told when a wallet the tape is showing has no name, so the lookup goes out while that fill is still
 * on screen rather than on the next turn of a timer.
 */
export function subscribeTapeNameWants(listener: () => void): () => void {
  wantListeners.add(listener);
  return () => void wantListeners.delete(listener);
}

/**
 * Up to `LOOKUP_BATCH` wallets for the next lookup, oldest fill first, dropping those whose fill is
 * long gone. The caller reports every answer through `learnTapeNames`, which clears the ask.
 */
export function tapeNamesWanted(nowMs: number = Date.now(), limit: number = LOOKUP_BATCH): readonly Readonly<{ address: string; timestampMs: number }>[] {
  for (const [wallet, atMs] of wanted) if (nowMs - atMs > WANT_TTL_MS) wanted.delete(wallet);
  return [...wanted].sort((a, b) => a[1] - b[1]).slice(0, limit).map(([address, timestampMs]) => ({ address, timestampMs }));
}

/**
 * What a lookup answered: a profile names the wallet, `null` says nothing does. Both are remembered,
 * so an unnamed wallet is not asked about again on its next fill.
 */
export function learnTapeNames(answers: ReadonlyMap<string, TraderProfile | null>, nowMs: number = Date.now()): void {
  for (const [wallet, profile] of answers) {
    wanted.delete(wallet);
    looked.delete(wallet);
    looked.set(wallet, { name: profile ? nameOf(profile.callsign, profile.avatarUrl) : null, atMs: nowMs });
  }
  while (looked.size > LOOKED_CAP) looked.delete(looked.keys().next().value!);
  republish(nowMs);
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

/** The people known by wallet now; it changes as the reads land. */
export function useTapeNames(): ReadonlyMap<string, TapeName> {
  return useSyncExternalStore(subscribeTapeNames, tapeNamesNow, () => NOBODY);
}
