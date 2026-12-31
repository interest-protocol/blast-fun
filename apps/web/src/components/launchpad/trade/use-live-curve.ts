import { useCallback, useEffect, useSyncExternalStore } from "react";

import { coinKey } from "#web/components/launchpad/market-stream-hub.ts";
import { liveFreshness } from "#web/components/social/home/activity-hints.ts";
import { browserGapTimers, hintedGap, NEW_POSTS_MIN_GAP_MS, NEW_POSTS_POLL_MS, type FreshnessHint } from "#web/components/social/home/feed-freshness.ts";
import type { ActionState } from "../transaction/action-machine";
import type { TradeDirection } from "./curve-adapter";
import type { Controllers } from "./curve-trade-provider-model";
import type { CurveTradeSession } from "./CurveTradeProvider";

/** A node that never answers must not hold up every read after it. */
const READ_TIMEOUT_MS = 10_000;

/** The phases with no trade under way. From a review until the end of a trade, the number on screen is the one agreed to. */
const PRICED_LIVE: ReadonlySet<ActionState<unknown>["phase"]> = new Set(["editing", "blocked", "rejected", "failed", "succeeded"]);

/** Whether this side shows a price that may still move: its amount is typed, and neither side has a trade under way. */
export function pricesLive({ buy, sell }: Controllers, direction: TradeDirection): boolean {
  const states = { buy: buy.getState(), sell: sell.getState() };
  return PRICED_LIVE.has(states.buy.phase) && PRICED_LIVE.has(states.sell.phase) && states[direction].input.amount.trim() !== "";
}

/**
 * Keeps the estimate on the curve as it is now, not as it was when the panel opened: other people's trades move it too.
 * The curve is read again, in place, after a trade of this coin and at least every `NEW_POSTS_POLL_MS`, never twice
 * within `NEW_POSTS_MIN_GAP_MS`. Nothing is read while the panel (`shown`) or the tab is out of sight, no amount is
 * typed, or a trade is under way; a read already out then is dropped.
 */
export function useLiveCurve({ curve, controllers, rereadCurve, curveReadAt }: CurveTradeSession, direction: TradeDirection, shown: boolean): void {
  const subscribe = useCallback((changed: () => void) => {
    const stopBuy = controllers.buy.subscribe(changed);
    const stopSell = controllers.sell.subscribe(changed);
    return () => {
      stopBuy();
      stopSell();
    };
  }, [controllers]);
  const live = useSyncExternalStore(subscribe, () => pricesLive(controllers, direction), () => false);
  const coin = curve.status === "ok" ? coinKey(curve.curve.launch.memeType) : null;
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- The cleanup below ends the subscription, the gate, the timeout and the read.
  useEffect(() => {
    if (!shown || !live || coin === null) return;
    let reading: AbortController | null = null;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let catchUp: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let missed: FreshnessHint | undefined;
    let repeated: FreshnessHint | undefined;
    const readAt = curveReadAt();
    const gate = hintedGap(NEW_POSTS_MIN_GAP_MS, browserGapTimers(), look, readAt);
    function look(hint?: FreshnessHint) {
      if (stopped || document.visibilityState === "hidden") return;
      if (reading) {
        missed = hint ?? missed;
        return;
      }
      // The gate keeps this trade for the same moment, and knows which one to look for.
      if (hint) clearTimeout(catchUp);
      if (!gate.admit(hint)) return;
      const read = new AbortController();
      timeout = setTimeout(() => read.abort(), READ_TIMEOUT_MS);
      reading = read;
      void rereadCurve(read.signal, () => !stopped && pricesLive(controllers, direction)).then((moved) => {
        clearTimeout(timeout);
        reading = null;
        // A node can answer from before the trade it was asked about, or not at all: that trade gets one more look.
        const again = missed ?? (moved || hint === repeated ? undefined : hint);
        repeated = missed ? undefined : again;
        missed = undefined;
        if (again) look(again);
      });
    }
    // A trade may have been missed while nothing was priced: the first look is as soon as the gap allows.
    const wait = readAt + NEW_POSTS_MIN_GAP_MS - Date.now();
    catchUp = wait > 0 ? setTimeout(look, wait) : undefined;
    if (wait <= 0) look();
    const off = liveFreshness("curve-quote", NEW_POSTS_POLL_MS, (hint) => hint.cause !== "hint" || coinKey(hint.trade?.coinType) === coin).subscribe(look);
    return () => {
      stopped = true;
      off();
      gate.cancel();
      clearTimeout(catchUp);
      clearTimeout(timeout);
      reading?.abort();
    };
  }, [coin, controllers, curveReadAt, direction, live, rereadCurve, shown]);
}
