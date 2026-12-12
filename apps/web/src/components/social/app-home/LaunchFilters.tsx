"use client";

import { useState } from "react";
import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { FollowingIcon, PieIcon } from "#web/components/blast-ui/Icons.tsx";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import { statKey, type Board } from "./app-home-live";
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
  if (error) return <EmptyState compact role="alert" title={error} action={<Button size="sm" onClick={clear}>Clear filters</Button>} />;
  return waiting ? <LoadingIndicator className={styles.notice} label="Filtering launches" /> : null;
}

export function useLaunchFilters(enabled: boolean, positions: Positions, signIn: () => void) {
  const [held, setHeld] = useState(false);
  const [followed, setFollowed] = useState(false);
  const signedOut = useSignedOut();
  const onlyHeld = enabled && held && !signedOut;
  const onlyFollowed = enabled && followed && !signedOut;
  const follows = useLaunchFollows(onlyFollowed);
  const error = onlyHeld && positions === "unavailable" ? "Positions unavailable"
    : onlyFollowed && follows.failed ? "Following unavailable" : null;
  const waiting = !error && ((onlyHeld && positions === "pending") || (onlyFollowed && !follows.keys));
  const controls = <div role="group" aria-label="Filter launches" className={styles.filters}>
    <Chip className={styles.chip} aria-label="Positions" pressed={onlyHeld} title="Coins you hold in this wallet"
      onClick={signedOut ? signIn : () => setHeld(!held)}><PieIcon /><span>Positions</span></Chip>
    <Chip className={styles.chip} aria-label="Following" pressed={onlyFollowed} title="Coins bought by traders you follow in the last 24 hours"
      onClick={signedOut ? signIn : () => setFollowed(!followed)}><FollowingIcon /><span>Following</span></Chip>
  </div>;
  const key = [onlyHeld, onlyFollowed, follows.viewer, waiting, error].join("|");
  const notice = filterNotice(error, waiting, () => { setHeld(false); setFollowed(false); });
  const heldKeys = onlyHeld ? positions : undefined;
  const followedKeys = onlyFollowed ? follows.keys : undefined;
  return { controls, key, notice, waiting, active: onlyHeld || onlyFollowed,
    filter: (lanes: Lanes) => filterLaunches(lanes, heldKeys, followedKeys) };
}

export type LaunchSelection = ReturnType<typeof useLaunchFilters>;
