"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { SOCIAL_FOLLOWING_WALLETS_PATH, socialFollowingWalletsSchema } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import { traderProfileKey } from "@blast/core/modules/social/contracts/trader-profiles.ts";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { loadTraderProfiles } from "#web/components/launchpad/activity/trader-profiles.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useViewerStateStore } from "../ViewerState";
import { callSocialApi, type TokenSource } from "../social-api";
import { forgetFollowedName, forgetFollowedNames, forgetTapeNames, learnTapeNames, setFollowedNames, subscribeTapeNameWants, tapeNamesWanted } from "./tape-names";

/** The followed people are read once and stay fresh this long; a follow or unfollow here reads them again. */
export const FOLLOWING_WALLETS_STALE_MS = 10 * 60_000;
/**
 * The lookup's pace. A wallet with no name is asked about as soon as its fill is on screen, after a
 * short wait that lets the wallets of a busy moment share one call, and then no sooner than
 * `LOOKUP_GAP_MS` after the last call. A turn of `LOOKUP_SWEEP_MS` picks up whatever a gap held back.
 *
 * So a tab pays one call per up to four wallets it has not seen, and nothing at all once it knows the
 * traders in front of it, which is the steady state: the same wallets come round again. The cost is
 * bounded by how many strangers the tape shows, not by how long it is open.
 */
export const LOOKUP_WAIT_MS = 300;
export const LOOKUP_GAP_MS = 2_000;
export const LOOKUP_SWEEP_MS = 10_000;
/** The call's own patience, as the coin page's trade list gives its profile read. */
export const LOOKUP_TIMEOUT_MS = 15_000;

/**
 * The shell's tape-name host, mounted once on every page. It draws nothing: it keeps this tab's record
 * of who the tape's wallets are, so a trade carries a name and a face instead of a short address
 * (`tape-names.ts`).
 *
 * Both of the map's fills live here. The followed-wallets read needs an account and answers before any
 * trade, so somebody the viewer follows is named on their first fill. The profile lookup needs no
 * account and names everybody else, a wallet at a time, as the tape shows wallets this tab has not
 * seen. Neither runs per trade, and nothing per viewer runs on the server when a trade lands.
 *
 * Off when the device's "Show trader names" switch is off, and then nobody is named.
 */
export function TapeNames({ account }: Readonly<{
  account: Readonly<{ accountId: string; getAccessToken: TokenSource }> | null;
}>) {
  const { buyAlerts } = useDevicePrefs();
  const client = useAppQueryClient();
  const viewer = useViewerStateStore();
  const accountId = account?.accountId ?? null;
  const getAccessToken = account?.getAccessToken;
  const read = useQuery({
    queryKey: queryKeys.me.followingWallets(accountId ?? undefined),
    queryFn: async ({ signal }) => {
      const result = await callSocialApi({ getAccessToken: getAccessToken!, signal }, SOCIAL_FOLLOWING_WALLETS_PATH, { method: "GET" }, socialFollowingWalletsSchema);
      if (result.status !== "ok") throw new Error(result.code ?? "following_wallets_unavailable");
      return result.body;
    },
    enabled: buyAlerts && getAccessToken !== undefined,
    staleTime: FOLLOWING_WALLETS_STALE_MS,
    // Another tab or device may follow or unfollow; this tab catches up within the same window.
    refetchInterval: FOLLOWING_WALLETS_STALE_MS,
    refetchOnWindowFocus: false,
  }, client);

  const people = buyAlerts ? read.data?.people : undefined;
  // `dataUpdatedAt` as well as the people themselves: an unfollow drops a name below (and so does a
  // failed refresh), and the next answer may be the very array we already had, which React Query hands
  // back by the same reference. Every landed read reconciles; an answer that changes nothing is a no-op.
  useEffect(() => {
    if (people) setFollowedNames(people);
    else forgetFollowedNames();
  }, [people, read.dataUpdatedAt]);
  // An unfollow here takes the followed fill's name off at once; the invalidated read then confirms it.
  useEffect(() => viewer?.subscribeFollowWrites((target, following) => {
    if (!following && target.kind === "account") forgetFollowedName(target.callsign);
  }), [viewer]);
  // Signing out, switching account, or turning the switch off: nothing of this viewer's survives it.
  useEffect(() => forgetTapeNames, [accountId, buyAlerts]);

  useEffect(() => {
    if (!buyAlerts) return;
    let live = true;
    let asking = false;
    let lastAt = 0;
    let timer: number | undefined;
    const ask = async () => {
      timer = undefined;
      if (asking) return;
      const traders = tapeNamesWanted();
      if (traders.length === 0) return;
      const since = Date.now() - lastAt;
      // Too soon after the last call: the sweep, or the next wallet, comes back to these.
      if (since < LOOKUP_GAP_MS) return void schedule(LOOKUP_GAP_MS - since);
      asking = true;
      lastAt = Date.now();
      try {
        const profiles = await loadTraderProfiles(traders, AbortSignal.timeout(LOOKUP_TIMEOUT_MS));
        // Every wallet asked about is recorded, named or not, so an unnamed one is not asked again on
        // its next fill. `loadTraderProfiles` has already checked that the answer covers exactly these.
        if (live) learnTapeNames(new Map(traders.map((trader) => [trader.address, profiles[traderProfileKey(trader)] ?? null])));
      } catch {
        // A failed lookup leaves the ask standing: a later turn tries again, and the tape keeps the
        // short address meanwhile. Nothing on screen depends on it.
      } finally {
        asking = false;
      }
    };
    function schedule(wait: number) {
      if (!live || timer !== undefined) return;
      timer = window.setTimeout(() => void ask(), wait);
    }
    const stop = subscribeTapeNameWants(() => schedule(LOOKUP_WAIT_MS));
    const sweep = window.setInterval(() => void ask(), LOOKUP_SWEEP_MS);
    return () => {
      live = false;
      stop();
      window.clearInterval(sweep);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [buyAlerts]);

  return null;
}
