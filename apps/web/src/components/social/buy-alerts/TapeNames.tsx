"use client";

import { useEffect } from "react";

import { useDevicePrefs } from "#web/components/blast-ui/device-prefs.ts";

import { EXPIRE_EVERY_MS, LOOKUP_SPREAD_MS, LOOKUP_SWEEP_MS, LOOKUP_TIMEOUT_MS, LOOKUP_WAIT_MS, NAME_SHARED_MS, nameReadWait } from "./tape-name-pacing.ts";
import { loadTraderName, TraderNameMissing, TraderNameRefused } from "./trader-name-read.ts";
import { expireTapeNames, learnTapeName, missTapeName, refuseTapeName, setTapeNamesEnabled, subscribeTapeNameWants, tapeNamesWanted, wantsSellReturn } from "./tape-names";

/** What one read came back with. A read never throws here, so the loop below needs no try of its own. */
type NameAnswer =
  | Readonly<{ outcome: "named"; profile: Awaited<ReturnType<typeof loadTraderName>> }>
  | Readonly<{ outcome: "refused" | "missing" | "failed" }>;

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
async function readOneName(tradeId: string, read: typeof loadTraderName): Promise<NameAnswer> {
  // Cleared once the race settles, which it almost always does by the answer arriving first. A timer
  // left behind would still wake the device up to a quarter-minute later to resolve a promise nobody
  // is holding, once per fill, for as long as the tape runs.
  let deadlineTimer: number | undefined;
  const deadline = new Promise<NameAnswer>((resolve) => {
    deadlineTimer = window.setTimeout(() => resolve({ outcome: "failed" }), LOOKUP_TIMEOUT_MS);
  });
  try {
    return await Promise.race([answerOf(tradeId, read), deadline]);
  } finally {
    if (deadlineTimer !== undefined) window.clearTimeout(deadlineTimer);
  }
}

async function answerOf(tradeId: string, read: typeof loadTraderName): Promise<NameAnswer> {
  try {
    return { outcome: "named", profile: await read(tradeId, AbortSignal.timeout(LOOKUP_TIMEOUT_MS), undefined, wantsSellReturn(tradeId)) };
  } catch (cause) {
    // A refusal is this ask being wrong, not the server being unwell: the caller settles the wallet
    // as unnamed so nothing asks again this window, instead of holding off and trying later.
    if (cause instanceof TraderNameMissing) return { outcome: "missing" };
    return { outcome: cause instanceof TraderNameRefused ? "refused" : "failed" };
  }
}

/**
 * The shell's tape-name host, mounted once on every page. It draws nothing: it keeps this tab's
 * record of who the tape's wallets are, so a trade carries a name and a face instead of a short
 * address (`tape-names.ts`).
 *
 * One read per fill the tape shows, the same for every viewer: it needs no account, and nothing per
 * viewer runs on the server when a trade lands.
 *
 * Off when the device's "Show trader names" switch is off, and then nobody is named and nothing is
 * read. Asleep while the tab is hidden: a tape nobody is looking at needs no names.
 */
export function TapeNames({ read: readName = loadTraderName }: Readonly<{
  /** Tests: the one read this host makes on its own behalf. */
  read?: typeof loadTraderName;
}>) {
  const { buyAlerts } = useDevicePrefs();

  // Before the reads below, so a switch turned off collects no wallets in the meantime.
  useEffect(() => {
    setTapeNamesEnabled(buyAlerts);
    return () => setTapeNamesEnabled(false);
  }, [buyAlerts]);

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
    // When the next read is allowed, kept apart from the timer because a hidden tab arms none: the
    // hold a failure earned would otherwise be forgotten, and the tab coming back would read at once.
    let allowedAt = 0;
    const spread = (wait: number) => wait + Math.random() * LOOKUP_SPREAD_MS;

    // The one place a read is armed. A turn already waiting is left alone, so nothing ever runs two
    // chains of reads at once: the sweep and a new wallet both come through here.
    function schedule(wait: number) {
      if (!live || timer !== undefined || document.visibilityState === "hidden") return;
      timer = window.setTimeout(() => {
        timer = undefined;
        void ask();
      }, Math.max(wait, allowedAt - Date.now()));
    }

    /**
     * What an answer decides, over any turn already waiting.
     *
     * A wallet arriving while a read is in flight arms a turn a few hundred ms out. If that read then
     * fails, `schedule` would leave the short turn in place and the hold the failure just earned would
     * be dropped on the floor -- the next read going out in 300 ms instead of 2 s, and a sick endpoint
     * asked at full speed through an outage. The answer always wins, so the hold always lands.
     */
    function rearm(wait: number) {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      schedule(wait);
    }

    async function ask() {
      if (asking || !live || document.visibilityState === "hidden") return;
      const next = tapeNamesWanted()[0];
      if (!next) return;
      asking = true;
      // As old as the answer can be: it may have been shared since before this tab asked, and the device may sleep before it lands.
      const saidAt = Date.now() - NAME_SHARED_MS;
      const answer = await readOneName(next, readName);
      asking = false;
      if (!live) return;
      if (answer.outcome === "named") {
        failures = 0;
        learnTapeName(next, answer.profile, saidAt, Date.now());
        // One that lapsed on its way names nobody.
        expireTapeNames();
      } else if (answer.outcome === "refused") {
        refuseTapeName(next);
      } else if (answer.outcome === "missing") {
        // Not indexed yet rather than nobody: the ask stands for one more turn, and the server never
        // cached this, so the next one can land. A second miss settles it as unnamed.
        failures = 0;
        if (!missTapeName(next)) refuseTapeName(next);
      } else {
        failures += 1;
      }
      const wait = nameReadWait(failures);
      allowedAt = Date.now() + wait;
      rearm(wait);
    }

    const stop = subscribeTapeNameWants(() => schedule(spread(LOOKUP_WAIT_MS)));
    // Fills already waiting when this effect ran, rather than arriving after it: the switch being
    // turned on over a tape that is already going, or a remount. Only the subscription above is
    // notified of a new want, so without this the first of them would wait for the sweep.
    if (tapeNamesWanted().length > 0) schedule(spread(LOOKUP_WAIT_MS));
    // What a hold, a hidden tab or a lost notification left behind, at whatever the holding-off says:
    // through `schedule`, so a sweep during an outage cannot shorten the hold or start a second chain.
    const sweep = window.setInterval(() => schedule(nameReadWait(failures)), LOOKUP_SWEEP_MS);
    // A tab brought back to the front drops the names that lapsed while it slept, then catches up on the fills, spread like any other.
    const woke = () => {
      if (document.visibilityState === "hidden") return;
      expireTapeNames();
      schedule(spread(LOOKUP_WAIT_MS));
    };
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
