"use client";

/*
 * The coins that are yours: the ones you hold (Positions), and the ones you follow or people you follow bought (Following).
 */
import { useMemo } from "react";

import type { AppHomeCoin } from "@blast/core/modules/social/contracts/app-home.ts";
import type { HomeV1Window } from "@blast/core/modules/social/contracts/home.ts";

import { inFollowing } from "./app-home-following.ts";
import { statKey } from "./app-home-live.ts";
import { launchReadIds } from "./LaunchFilters.tsx";
import type { Portfolio } from "./portfolio/use-portfolio.tsx";
import { useCoinRows, useFollowingRows, useKept } from "./use-following-rows.ts";

const NO_ROWS: readonly AppHomeCoin[] = [];

/** The filters for your own coins, each on its own. */
export type OwnFilters = Readonly<{ positions: boolean; following: boolean }>;
export type Holdings = Pick<Portfolio, "positions" | "positionOwner" | "positionPresales" | "heldOf">;

/** Every coin in this wallet, read by id. `empty`: the wallet was read and holds none. `unlisted`: how many of them the market cannot show. */
export function useHeldRows({ positions, positionOwner, positionPresales }: Holdings, window: HomeV1Window, active = true) {
  const known = active && typeof positions !== "string";
  const ids = launchReadIds(known ? positions : null, [positionPresales]).join();
  const wanted = useMemo(() => new Set(ids ? ids.split(",") : []), [ids]);
  const own = useCoinRows(wanted, window, known);
  // A trade reads the wallet and its coins again. The last list stays up until both answer.
  const kept = useKept(`${positionOwner}:${window}`, own.all, known && !own.loading);
  return {
    all: kept ?? NO_ROWS,
    empty: known && positions.size === 0,
    unlisted: known ? positions.size - wanted.size + own.missing.length : 0,
    loading: active && kept === null && positions !== "unavailable",
    failed: active && (positions === "unavailable" || (known && own.failed)),
    fetching: own.fetching,
    retry: known ? own.refetch : undefined,
  };
}

/** Why a personal list is empty: nothing in the wallet, nothing in it with a market here, nobody and nothing followed, no recent buys, or no coin in both. */
export type PersonalEmpty = "wallet" | "unlisted" | "none" | "quiet" | "shared";
type PersonalState = "rows" | "loading" | "failed" | PersonalEmpty;

function stateOfHeld(held: ReturnType<typeof useHeldRows>): PersonalState {
  if (held.all.length > 0) return "rows";
  if (held.failed) return "failed";
  if (held.loading) return "loading";
  return held.empty ? "wallet" : "unlisted";
}

/** Both filters on: the coins you hold that Following has too, once both have answered. */
function bothState(held: PersonalState, followed: PersonalState, rows: number): PersonalState {
  if (rows > 0) return "rows";
  for (const state of ["failed", "loading"] as const) if (held === state || followed === state) return state;
  if (held !== "rows") return held;
  return followed === "rows" ? "shared" : followed;
}

/**
 * Trending's list with Positions, Following or both on, over a timeframe the personal reads have. Off, neither reads.
 */
export function usePersonalRows(window: HomeV1Window, { positions, following }: OwnFilters, holdings: Holdings) {
  const followed = useFollowingRows(window, following);
  const held = useHeldRows(holdings, window, positions);
  const both = positions && following;
  const all = useMemo(() => {
    if (!positions) return followed.all;
    if (!following) return held.all;
    const keys = new Set(followed.all.flatMap((row) => row.presale_id ? [statKey(row.coin_type), row.presale_id] : [statKey(row.coin_type)]));
    return held.all.filter((row) => inFollowing(keys, row));
  }, [followed.all, following, held.all, positions]);
  if (!positions) return { ...followed, name: "Following", unlisted: 0 };
  const heldState = stateOfHeld(held);
  const mine = {
    all, name: "Positions", missing: [], unlisted: held.loading ? 0 : held.unlisted, failed: held.failed, state: heldState,
    gap: held.failed && all.length > 0 ? "Some of your coins couldn’t refresh." : null,
    error: null, callsign: holdings.positionOwner, unread: false, pending: false, retryMore: undefined,
    fetching: held.fetching, refetch: async () => { await held.retry?.(); },
  };
  if (!both) return mine;
  return {
    ...mine, name: "Positions and Following", failed: held.failed || followed.failed, gap: mine.gap ?? followed.gap,
    state: bothState(heldState, followed.state, all.length), error: followed.error,
    callsign: `${mine.callsign}:${followed.callsign}`, unread: followed.unread, pending: followed.pending, retryMore: followed.retryMore,
    fetching: held.fetching || followed.fetching,
    refetch: () => Promise.all([held.failed && held.retry?.(), followed.failed && followed.refetch()]),
  };
}
