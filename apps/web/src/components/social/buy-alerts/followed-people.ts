"use client";

import { useSyncExternalStore } from "react";

import { personName } from "@blast/core/web/format.ts";
import type { SocialBuyAlert } from "@blast/core/modules/social/contracts/buy-alerts.ts";

/**
 * The people this tab has put to a wallet: everyone the viewer follows whose buy has landed here.
 *
 * A trade on the tape names its wallet and nothing else, so a followed person used to get a card of their
 * own. The tape now carries them instead: once a buy of theirs has been read (`FollowedBuyAlerts` reads
 * the public card for it), their name and face stand in for the short address, on that buy and on every
 * later trade of theirs. Nobody else's trade changes.
 *
 * One record per tab, kept in memory: a reload reads the cards again.
 */
export type FollowedPerson = Readonly<{ name: string; avatar: string | null }>;

const people = new Map<string, FollowedPerson>();
const listeners = new Set<() => void>();
/** A new identity on every change, so React re-renders what shows a name. */
let shown: ReadonlyMap<string, FollowedPerson> = new Map();
/** The server has read no card, and `useSyncExternalStore` must have one stable value for it. */
const NOBODY: ReadonlyMap<string, FollowedPerson> = new Map();

/** The person behind a buying wallet, from the card read for one of their buys. */
export function rememberFollowedPerson(card: SocialBuyAlert): void {
  const known = people.get(card.wallet);
  const person: FollowedPerson = { name: personName(card.actor), avatar: card.actor.avatar_url };
  if (known && known.name === person.name && known.avatar === person.avatar) return;
  people.set(card.wallet, person);
  shown = new Map(people);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The people known by wallet at this moment. The hook below is how a component should read them. */
export function followedPeopleNow(): ReadonlyMap<string, FollowedPerson> {
  return shown;
}

/** The people known by wallet now; it changes as their cards are read. */
export function useFollowedPeople(): ReadonlyMap<string, FollowedPerson> {
  return useSyncExternalStore(subscribe, followedPeopleNow, () => NOBODY);
}

/** Tests only, and a sign-out: the next viewer follows their own people. */
export function forgetFollowedPeople(): void {
  if (people.size === 0) return;
  people.clear();
  shown = NOBODY;
  for (const listener of listeners) listener();
}
