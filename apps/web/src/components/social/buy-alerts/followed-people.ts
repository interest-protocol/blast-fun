"use client";

import { useSyncExternalStore } from "react";

import { personName } from "@blast/core/lib/format.ts";
import type { SocialFollowingWallets } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import { buyerTone, type AvatarTone } from "#web/components/blast-ui/kit/AvatarBall.tsx";

/**
 * The people behind the wallets the viewer follows, by wallet address.
 *
 * A trade on the tape names its wallet and nothing else, so a followed person used to get a card of
 * their own. The tape carries them instead: their name and face stand in for the short address, on the
 * desktop pill and the phone ticker, from the first trade of theirs that lands. The names come with the
 * followed-wallets read (`FollowedPeople.tsx`), before any trade, because a trade is on the pill for
 * eight seconds and a name fetched per trade would arrive after it had gone.
 *
 * One record per tab, kept in memory and replaced whole by each read, so unfollowing somebody, or their
 * account going private, takes their name off the tape within the read's window.
 */
export type FollowedPerson = Readonly<{ callsign: string; name: string; avatar: string | null; tone: AvatarTone }>;

const NOBODY: ReadonlyMap<string, FollowedPerson> = new Map();
const listeners = new Set<() => void>();
/** A new identity on every change, so React redraws what shows a name; `NOBODY` until a read lands. */
let shown: ReadonlyMap<string, FollowedPerson> = NOBODY;

function publish(next: ReadonlyMap<string, FollowedPerson>) {
  shown = next;
  for (const listener of listeners) listener();
}

/** True when both maps hold the same people, so a read that changes nothing redraws nothing. */
function same(a: ReadonlyMap<string, FollowedPerson>, b: ReadonlyMap<string, FollowedPerson>) {
  if (a.size !== b.size) return false;
  for (const [wallet, person] of a) {
    const other = b.get(wallet);
    if (!other || other.callsign !== person.callsign || other.name !== person.name || other.avatar !== person.avatar || other.tone !== person.tone) return false;
  }
  return true;
}

/** The people the viewer follows now, as the read reports them. It replaces whoever was known. */
export function setFollowedPeople(people: SocialFollowingWallets["people"]): void {
  const next = new Map<string, FollowedPerson>();
  for (const { wallet, actor } of people) {
    // A tint of their own, from their callsign: the phone draws no ball at all without one, and a
    // person with no picture would be a bare name (`PhoneTicker`). The desktop pill already tints by name.
    next.set(wallet, { callsign: actor.callsign, name: personName(actor), avatar: actor.avatar_url, tone: buyerTone(actor.callsign) });
  }
  if (!same(next, shown)) publish(next);
}

/**
 * Somebody the viewer just unfollowed, by callsign: their name goes off the tape with the tap, not when
 * the next read answers. The read that follows is still the authority on who is named.
 */
export function forgetFollowedPerson(callsign: string): void {
  const next = new Map<string, FollowedPerson>();
  for (const [wallet, person] of shown) if (person.callsign !== callsign) next.set(wallet, person);
  if (next.size !== shown.size) publish(next);
}

/** Nobody: signing out, switching account, or turning the switch off. */
export function forgetFollowedPeople(): void {
  if (shown.size !== 0) publish(NOBODY);
}

/** The people known by wallet at this moment. The hook below is how a component should read them. */
export function followedPeopleNow(): ReadonlyMap<string, FollowedPerson> {
  return shown;
}

/** Tests: the notification the hook is built on, without React. */
export function subscribeFollowedPeople(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The people known by wallet now; it changes as the read lands. */
export function useFollowedPeople(): ReadonlyMap<string, FollowedPerson> {
  return useSyncExternalStore(subscribeFollowedPeople, followedPeopleNow, () => NOBODY);
}
