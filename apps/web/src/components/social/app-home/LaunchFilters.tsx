"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { replaceUrl } from "#web/lib/replace-url.ts";
import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { LaunchFilterControls } from "#web/components/blast-ui/blocks/home/LaunchFilterControls.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { inFollowing } from "./app-home-following";
import { statKey, type Board } from "./app-home-live";
import { HomeRetry } from "./HomeRetry";
import type { Portfolio } from "./portfolio/use-portfolio";
import { useLaunchFollows, useSignedOut } from "./use-following-rows";
import styles from "./LaunchFilters.module.css";

export type Positions = ReadonlySet<string> | "pending" | "unavailable";
type Lanes = Record<AppHomeColumn, Board[AppHomeColumn] | null>;

/** Undefined disables a filter. A pending or failed read must never reveal unrelated rows. */
export function filterLaunches(lanes: Lanes, held?: Positions, followed?: ReadonlySet<string> | null): Lanes {
  if (held === undefined && followed === undefined) return lanes;
  const select = (rows: Lanes[AppHomeColumn]) => rows?.filter(row => {
    return (held === undefined || (typeof held !== "string" && held.has(statKey(row.coin_type)))) &&
      (followed === undefined || (followed !== null && inFollowing(followed, row)));
  }) ?? null;
  return { new: select(lanes.new), graduating: select(lanes.graduating), graduated: select(lanes.graduated) };
}

function followingRetry(follows: ReturnType<typeof useLaunchFollows>) {
  return <HomeRetry failed fetching={follows.fetching} name="Following" onRetry={follows.refetch} />;
}

function filterNotice(error: string | null, waiting: boolean, clear: () => void, follows: ReturnType<typeof useLaunchFollows>) {
  if (error) {
    const positions = error === "Positions unavailable";
    const code = positions ? "positions_unavailable" : "following_unavailable";
    return <EmptyState compact role="alert" title={error} action={<div className={styles.actions}>
      {!positions && followingRetry(follows)}
      <KitButton size="sm" onClick={clear}>Clear filters</KitButton>
    </div>}>
      <DiagnosticCode generic={error} message={diagnosticMessage(error, { code })} />
    </EmptyState>;
  }
  return waiting ? <LoadingIndicator className={styles.notice} label="Filtering launches" /> : null;
}

/** What a Following list on screen leaves out: a half that did not load, with its Retry, or the results past the cap. */
function followingNotice(follows: ReturnType<typeof useLaunchFollows>) {
  if (follows.gap) return <div className={styles.notice} role="status">{follows.gap} {followingRetry(follows)}</div>;
  return follows.limit ? <div className={styles.notice} role="status">Following covers only the first {follows.limit} results.</div> : null;
}

function filterStatus(positions: Positions | undefined, followed: boolean, follows: ReturnType<typeof useLaunchFollows>) {
  const error = positions === "unavailable" ? "Positions unavailable"
    : followed && follows.failed ? "Following unavailable" : null;
  const waiting = !error && ((positions === "pending") || (followed && !follows.keys));
  return { error, waiting };
}

const changed = "blast:launch-filters";
function subscribe(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener(changed, notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener(changed, notify);
  };
}

export function launchFilterUrl(href: string, held: boolean, followed: boolean): URL {
  const url = new URL(href);
  for (const [key, active] of [["positions", held], ["followBuys", followed]] as const) {
    if (active) url.searchParams.set(key, "1");
    else url.searchParams.delete(key);
  }
  return url;
}

function selectFilters(held: boolean, followed: boolean) {
  replaceUrl(launchFilterUrl(window.location.href, held, followed));
  window.dispatchEvent(new Event(changed));
}

/** Only share the switches. Each viewer reads their own wallet, and the coins and people they follow. */
export function useLaunchSwitches(enabled: boolean) {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const params = new URLSearchParams(search);
  const signedOut = useSignedOut();
  return { signedOut, onlyHeld: enabled && !signedOut && params.get("positions") === "1",
    onlyFollowed: enabled && !signedOut && params.get("followBuys") === "1" };
}

type Membership = Readonly<{ owner: string; keys: ReadonlySet<string> }>;

/** The summary and full holdings finish separately after a trade. Keep only the
 * visible filter's coin keys between them, never balances or sell eligibility. */
export function launchMembership(previous: Membership | null, owner: string | null, positions: Positions | undefined): Membership | null {
  if (!owner || !positions || positions === "unavailable") return null;
  if (positions === "pending") return previous?.owner === owner ? previous : null;
  if (previous?.owner === owner && previous.keys.size === positions.size) {
    if (previous.keys === positions) return previous;
    for (const key of positions) {
      if (!previous.keys.has(key)) return { owner, keys: positions };
    }
    return previous;
  }
  return { owner, keys: positions };
}

export function useLaunchFilters(switches: ReturnType<typeof useLaunchSwitches>, { positions, positionOwner, positionPresales }: Pick<Portfolio, "positions" | "positionOwner" | "positionPresales">, signIn: () => void, worth?: string | null) {
  const { signedOut, onlyHeld, onlyFollowed } = switches;
  const follows = useLaunchFollows(onlyFollowed);
  const [previous, setPrevious] = useState<Membership | null>(null);
  const current = onlyHeld ? positions : undefined;
  const membership = launchMembership(previous, positionOwner, current);
  if (membership !== previous) setPrevious(membership);
  const heldKeys = membership?.keys ?? current;
  const followedKeys = onlyFollowed ? follows.keys : undefined;
  const { error, waiting } = filterStatus(heldKeys, onlyFollowed, follows);
  const controls = <LaunchFilterControls held={onlyHeld} followed={onlyFollowed} worth={signedOut ? undefined : worth}
    onHeld={signedOut ? signIn : () => selectFilters(!onlyHeld, onlyFollowed)}
    onFollowed={signedOut ? signIn : () => selectFilters(onlyHeld, !onlyFollowed)} />;
  // A holdings refresh can briefly return pending. Only a different selection owns a new order.
  const key = JSON.stringify([onlyHeld, onlyFollowed, follows.viewer, onlyHeld ? positionOwner : null]);
  const notice = filterNotice(error, waiting, () => selectFilters(false, false), follows) ?? followingNotice(follows);
  // The coins both switches keep, once each has settled.
  const members = useMemo(() => launchMembers(heldKeys, followedKeys, positionPresales), [heldKeys, followedKeys, positionPresales]);
  // The same coins after a refresh are the same read, so their ids keep one identity.
  const ids = launchReadIds(members, [positionPresales, follows.presaleIds]).join();
  const readIds = useMemo(() => new Set(ids ? ids.split(",") : []), [ids]);
  const reason = launchEmptyReason(heldKeys, followedKeys, follows.following, follows.limit);
  return { controls, key, notice, waiting, held: onlyHeld, followed: onlyFollowed, reason, members, readIds,
    clear: () => selectFilters(false, false), failed: Boolean(error), active: onlyHeld || onlyFollowed,
    filter: (lanes: Lanes) => filterLaunches(lanes, heldKeys, followedKeys) };
}

/** Every coin the switches keep, on a lane or not; null while both are off or one has not settled. `presales`: the sale each held coin came from. */
export function launchMembers(held: Positions | undefined, followed: ReadonlySet<string> | null | undefined, presales?: ReadonlyMap<string, string>): ReadonlySet<string> | null {
  if (typeof held === "string" || followed === null) return null;
  if (held && followed) return new Set([...held].filter((key) => inFollowing(followed, { coin_type: key, presale_id: presales?.get(key) })));
  return held ?? followed ?? null;
}

/** What the by-id read takes for each of those coins. It refuses a whole batch over one type it cannot read, such as a pool's LP token. */
export function launchReadIds(members: ReadonlySet<string> | null, presales: readonly (ReadonlyMap<string, string> | undefined)[]): readonly string[] {
  return [...members ?? []].map((key) => presales.find((ids) => ids?.has(key))?.get(key) ?? key)
    .filter((id) => COIN_TYPE.test(id) || SUI_OBJECT_ID_PATTERN.test(id)).toSorted();
}

/** Only a complete read can explain an empty board across all stages. */
export function launchEmptyReason(held: Positions | undefined, buys: ReadonlySet<string> | null | undefined, following: number | null | undefined, limit: number | null) {
  if (buys?.size === 0 && !limit) return following === 0 ? "none" : "quiet";
  if (held && typeof held !== "string" && held.size === 0) return "wallet";
  return null;
}

export type LaunchSelection = ReturnType<typeof useLaunchFilters>;
