"use client";

import { useEffect, useRef } from "react";
import { isContinuousLinear, vestingAmounts, vestingPath } from "@blast/core/modules/vesting/model.ts";
import { useToast } from "../blast-ui/Toasts.tsx";
import { useActiveWallet } from "../social/use-active-wallet.ts";
import { useWalletSchedules } from "../social/portfolio/ReceivedSchedules.tsx";
import { payable, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { shownUnlocks, useShownUnlocks } from "./unlocks-shown.ts";
import { useReleaseClock } from "./use-directory.ts";

export function useUnlocks() {
  const identity = useActiveWallet();
  const wallet = identity.wallet?.address ?? undefined;
  const read = useWalletSchedules(wallet);
  const rows = wallet && !read.isError && read.data?.wallet === wallet ? read.data.schedules : [];
  const now = useReleaseClock(rows, read.dataUpdatedAt, "alerts");
  const pending = identity.isPending || (read.isFetching && !read.isFetchedAfterMount);
  return { pending, rows: rows.filter(row => payable(row, wallet ?? null, now)), now };
}

function milestone(row: DirectoryRow, now: bigint) {
  const amounts = vestingAmounts(row, now)!;
  if (amounts.unvested === 0n) return "final";
  return isContinuousLinear(row.terms) ? "started" : String(amounts.vested);
}

/** Browser-local delivery. Coalesce simultaneous unlocks into one link to the inbox. One the open page lists counts as told. */
export function useVestingAlerts() {
  const { rows, now } = useUnlocks();
  const toast = useToast();
  const change = useShownUnlocks();
  const seen = useRef(new Map<string, string>());
  useEffect(() => {
    // A page that opened in this same commit has said what it lists by now.
    const shown = shownUnlocks();
    if (shown === null) return;
    const listed = new Set(shown.split(","));
    const fresh = rows.filter(row => {
      const key = "blast:unlock:" + row.schedule_id;
      const mark = milestone(row, now);
      if (seen.current.get(key) === mark) return false;
      seen.current.set(key, mark);
      try {
        if (localStorage.getItem(key) === mark) return false;
        localStorage.setItem(key, mark);
      } catch { /* Memory still deduplicates when browser storage is disabled. */ }
      return !listed.has(row.schedule_id);
    });
    if (fresh.length) toast(fresh.length === 1 ? "Vesting ready to claim" : fresh.length + " vestings ready to claim", {
      href: fresh.length === 1 ? vestingPath(fresh[0]!.schedule_id) : "/vesting?view=receiving",
      link: "View vesting",
    });
  }, [rows, now, change, toast]);
  return null;
}

export function VestingAlerts() {
  useVestingAlerts();
  return null;
}
