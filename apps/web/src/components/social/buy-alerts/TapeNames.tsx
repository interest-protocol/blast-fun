"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { SOCIAL_FOLLOWING_WALLETS_PATH, socialFollowingWalletsSchema } from "@blast/core/modules/social/contracts/buy-alerts.ts";
import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useViewerStateStore } from "../ViewerState";
import { callSocialApi, type TokenSource } from "../social-api";
import { loadTraderName, TraderNameRefused } from "./trader-name-read.ts";
import { expireTapeNames, failTapeName, forgetFollowedName, forgetFollowedNames, learnTapeName, refuseTapeName, setFollowedNames, setTapeNamesEnabled, subscribeTapeNameWants, tapeNamesWanted } from "./tape-names";

/** The followed people are read once and stay fresh this long; a follow or unfollow here reads them again. */
export const FOLLOWING_WALLETS_STALE_MS = 10 * 60_000;
/**
 * The pace of the name reads.
 *
 * A wallet with no name is read as soon as its fill is on screen, after a short wait plus a spread of
 * up to `LOOKUP_SPREAD_MS`. The wait lets the wallets of one moment queue together; the spread is
 * because every tab watching the same board gets the same fill at the same instant, and ten thousand
 * tabs asking in the same 50 ms would be a stampede however cacheable the URL is. One read at a time,
 * `LOOKUP_GAP_MS` between them.
 *
 * Each read is one wallet at one chain time, so its URL is the same in every tab and the answer is
 * shared for 10 s at the edge: the origin reads a stranger once, not once per tab. A tab's own cost
 * is one read per wallet it has not seen in the last minute, and none at all for the traders already
 * in front of it, which is the steady state.
 *
 * A read that fails waits `FAIL_HOLD_MS`, doubled per failure up to `FAIL_HOLD_CAP_MS` and spread, so
 * a sick endpoint is asked less and less rather than every turn. A refusal is not retried at all.
 */
export const LOOKUP_WAIT_MS = 300;
export const LOOKUP_SPREAD_MS = 1_500;
export const LOOKUP_GAP_MS = 250;
export const LOOKUP_TIMEOUT_MS = 15_000;
export const FAIL_HOLD_MS = 2_000;
export const FAIL_HOLD_CAP_MS = 60_000;
/** A turn that picks up whatever a hold, a hidden tab or a lost notification left behind. */
export const LOOKUP_SWEEP_MS = 30_000;
/**
 * How often names past their window are taken off the tape. It costs nothing — no read, no request —
 * and it has to be its own clock: the tape goes quiet, the phone keeps the last trade on screen, and
 * no fill then arrives to notice that a name has lapsed. Worst case a name is this much older than
 * `ANSWER_TTL_MS` when it goes.
 */
export const EXPIRE_EVERY_MS = 10_000;

/**
 * How long to wait before the next read: the gap between two good ones, or a hold that doubles with
 * each failure in a row up to its cap. Every wait but the gap carries a spread of up to
 * `LOOKUP_SPREAD_MS`, because ten thousand tabs see the same fill in the same instant and a fixed
 * wait would send them all at once.
 */
export function nameReadWait(failures: number, spread: number = Math.random()): number {
  if (failures === 0) return LOOKUP_GAP_MS;
  return Math.min(FAIL_HOLD_MS * 2 ** (failures - 1), FAIL_HOLD_CAP_MS) + spread * LOOKUP_SPREAD_MS;
}

/** What one read came back with. A read never throws here, so the loop below needs no try of its own. */
type NameAnswer =
  | Readonly<{ outcome: "named"; profile: Awaited<ReturnType<typeof loadTraderName>> }>
  | Readonly<{ outcome: "refused" | "failed" }>;

/**
 * One wallet's read, with its failures turned into an answer. It lives out here rather than inside
 * the host's effect because the React compiler will not compile a `try` in a hook's body, and the
 * loop reads better for it: schedule, ask, record.
 *
 * It always settles, inside `LOOKUP_TIMEOUT_MS`, whatever the read does. The signal aborts the
 * request itself, but a gate refusal sends `gatedFetch` to `/api/gate/refresh` without one
 * (`api-gate-client.ts`), so a refresh that stalls would leave this pending — and with it the one
 * read slot, for as long as the tab is open. The deadline below is what guarantees the loop keeps
 * its promise to come back; a read still in flight past it is simply ignored.
 */
async function readOneName(trader: Readonly<{ address: string; timestampMs: number }>, read: typeof loadTraderName): Promise<NameAnswer> {
  const deadline = new Promise<NameAnswer>((resolve) => {
    setTimeout(() => resolve({ outcome: "failed" }), LOOKUP_TIMEOUT_MS);
  });
  return Promise.race([answerOf(trader, read), deadline]);
}

async function answerOf(trader: Readonly<{ address: string; timestampMs: number }>, read: typeof loadTraderName): Promise<NameAnswer> {
  try {
    return { outcome: "named", profile: await read(trader, AbortSignal.timeout(LOOKUP_TIMEOUT_MS)) };
  } catch (cause) {
    // A refusal is this ask being wrong, not the server being unwell: the caller settles the wallet
    // as unnamed so nothing asks again this window, instead of holding off and trying later.
    return { outcome: cause instanceof TraderNameRefused ? "refused" : "failed" };
  }
}

/**
 * The shell's tape-name host, mounted once on every page. It draws nothing: it keeps this tab's
 * record of who the tape's wallets are, so a trade carries a name and a face instead of a short
 * address (`tape-names.ts`).
 *
 * Both of the map's fills live here. The followed-wallets read needs an account and answers before
 * any trade, so somebody the viewer follows is named on their first fill. The per-wallet read needs
 * no account and names everybody else as the tape shows wallets this tab has not seen. Neither runs
 * per trade, and nothing per viewer runs on the server when a trade lands.
 *
 * Off when the device's "Show trader names" switch is off, and then nobody is named and nothing is
 * read. Asleep while the tab is hidden: a tape nobody is looking at needs no names.
 */
export function TapeNames({ account, read: readName = loadTraderName }: Readonly<{
  account: Readonly<{ accountId: string; getAccessToken: TokenSource }> | null;
  /** Tests: the one read this host makes on its own behalf. */
  read?: typeof loadTraderName;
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

  // Before the reads below, so a switch turned off collects no wallets in the meantime.
  useEffect(() => {
    setTapeNamesEnabled(buyAlerts);
    return () => setTapeNamesEnabled(false);
  }, [buyAlerts]);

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
  // Signing out or switching account: the next viewer follows their own people. A looked-up name is
  // nobody's in particular, so it stays and its own window decides when it lapses.
  useEffect(() => forgetFollowedNames, [accountId, buyAlerts]);

  // On its own clock, and whether or not the tab is in front: a name past its window comes off the
  // tape even when nothing is trading, which is what going private must mean for a tab left open.
  useEffect(() => {
    if (!buyAlerts) return;
    const expiry = window.setInterval(() => expireTapeNames(), EXPIRE_EVERY_MS);
    return () => window.clearInterval(expiry);
  }, [buyAlerts]);

  useEffect(() => {
    if (!buyAlerts) return;
    let live = true;
    let asking = false;
    let failures = 0;
    let timer: number | undefined;
    const spread = (wait: number) => wait + Math.random() * LOOKUP_SPREAD_MS;

    // The one place a read is armed. A turn already waiting is left alone, so nothing ever runs two
    // chains of reads at once: the sweep and a new wallet both come through here.
    function schedule(wait: number) {
      if (!live || timer !== undefined || document.visibilityState === "hidden") return;
      timer = window.setTimeout(() => {
        timer = undefined;
        void ask();
      }, wait);
    }

    async function ask() {
      if (asking || !live || document.visibilityState === "hidden") return;
      const next = tapeNamesWanted()[0];
      if (!next) return;
      asking = true;
      const answer = await readOneName(next, readName);
      asking = false;
      if (!live) return;
      if (answer.outcome === "named") {
        failures = 0;
        learnTapeName(next.address, answer.profile);
      } else if (answer.outcome === "refused") {
        refuseTapeName(next.address);
      } else {
        failures += 1;
        // A name that was holding the screen while this answer was on its way goes now.
        failTapeName(next.address);
      }
      schedule(nameReadWait(failures));
    }

    const stop = subscribeTapeNameWants(() => schedule(spread(LOOKUP_WAIT_MS)));
    // What a hold, a hidden tab or a lost notification left behind, at whatever the holding-off says:
    // through `schedule`, so a sweep during an outage cannot shorten the hold or start a second chain.
    const sweep = window.setInterval(() => schedule(nameReadWait(failures)), LOOKUP_SWEEP_MS);
    // A tab brought back to the front catches up on the fills it slept through, spread like any other.
    const woke = () => void (document.visibilityState === "visible" && schedule(spread(LOOKUP_WAIT_MS)));
    document.addEventListener("visibilitychange", woke);
    return () => {
      live = false;
      stop();
      document.removeEventListener("visibilitychange", woke);
      window.clearInterval(sweep);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [buyAlerts, readName]);

  return null;
}
