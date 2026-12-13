"use client";

import { useSyncExternalStore } from "react";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { replaceHomeUrl } from "./use-home-prefs";
import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { FollowingIcon, PieIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import { statKey, type Board } from "./app-home-live";
import type { Portfolio } from "./portfolio/use-portfolio";
import { useLaunchFollows, useSignedOut } from "./use-following-rows";
import styles from "./LaunchFilters.module.css";

export type Positions = ReadonlySet<string> | "pending" | "unavailable";
type Lanes = Record<AppHomeColumn, Board[AppHomeColumn] | null>;

/** Undefined disables a filter. A pending or failed read must never reveal unrelated rows. */
export function filterLaunches(lanes: Lanes, held?: Positions, followed?: ReadonlySet<string> | null): Lanes {
  if (held === undefined && followed === undefined) return lanes;
  const select = (rows: Lanes[AppHomeColumn]) => rows?.filter(row => {
    const id = statKey(row.coin_type);
    return (held === undefined || (typeof held !== "string" && held.has(id))) &&
      (followed === undefined || followed?.has(id));
  }) ?? null;
  return { new: select(lanes.new), graduating: select(lanes.graduating), graduated: select(lanes.graduated) };
}

function filterNotice(error: string | null, waiting: boolean, clear: () => void) {
  if (error) {
    const code = error === "Positions unavailable" ? "positions_unavailable" : "following_unavailable";
    return <EmptyState compact role="alert" title={error} action={<KitButton size="sm" onClick={clear}>Clear filters</KitButton>}>
      <DiagnosticCode generic={error} message={diagnosticMessage(error, { code })} />
    </EmptyState>;
  }
  return waiting ? <LoadingIndicator className={styles.notice} label="Filtering launches" /> : null;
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
  replaceHomeUrl(launchFilterUrl(window.location.href, held, followed));
  window.dispatchEvent(new Event(changed));
}

/** Only share the switches. Each viewer reads their own wallet and followed traders. */
export function useLaunchSwitches(enabled: boolean) {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const params = new URLSearchParams(search);
  const signedOut = useSignedOut();
  return { signedOut, onlyHeld: enabled && !signedOut && params.get("positions") === "1",
    onlyFollowed: enabled && !signedOut && params.get("followBuys") === "1" };
}

export function useLaunchFilters(switches: ReturnType<typeof useLaunchSwitches>, { positions, positionOwner }: Pick<Portfolio, "positions" | "positionOwner">, signIn: () => void) {
  const { signedOut, onlyHeld, onlyFollowed } = switches;
  const follows = useLaunchFollows(onlyFollowed);
  const heldKeys = onlyHeld ? positions : undefined;
  const followedKeys = onlyFollowed ? follows.keys : undefined;
  const { error, waiting } = filterStatus(heldKeys, onlyFollowed, follows);
  const controls = <div role="group" aria-label="Filter launches" className={styles.filters}>
    <Chip className={styles.chip} aria-label="Positions" pressed={onlyHeld} title="Coins you hold in this wallet"
      onClick={signedOut ? signIn : () => selectFilters(!onlyHeld, onlyFollowed)}><PieIcon /><span>Positions</span></Chip>
    <Chip className={styles.chip} aria-label="Following" pressed={onlyFollowed} title="Coins bought by traders you follow in the last 24 hours"
      onClick={signedOut ? signIn : () => selectFilters(onlyHeld, !onlyFollowed)}><FollowingIcon /><span>Following</span></Chip>
  </div>;
  // A holdings refresh can briefly return pending. Only a different selection owns a new order.
  const key = JSON.stringify([onlyHeld, onlyFollowed, follows.viewer, onlyHeld ? positionOwner : null]);
  const notice = filterNotice(error, waiting, () => selectFilters(false, false)) ??
    (follows.limit ? <div className={styles.notice} role="status">Following covers only the first {follows.limit} results.</div> : null);
  const reason = launchEmptyReason(heldKeys, followedKeys, follows.following, follows.limit);
  return { controls, key, notice, waiting, held: onlyHeld, followed: onlyFollowed, reason,
    clear: () => selectFilters(false, false), failed: Boolean(error), active: onlyHeld || onlyFollowed,
    filter: (lanes: Lanes) => filterLaunches(lanes, heldKeys, followedKeys) };
}

/** Only a complete read can explain an empty board across all stages. */
export function launchEmptyReason(held: Positions | undefined, buys: ReadonlySet<string> | null | undefined, following: number | null | undefined, limit: number | null) {
  if (buys?.size === 0 && !limit) return following === 0 ? "none" : "quiet";
  if (held && typeof held !== "string" && held.size === 0) return "wallet";
  return null;
}

export type LaunchSelection = ReturnType<typeof useLaunchFilters>;
