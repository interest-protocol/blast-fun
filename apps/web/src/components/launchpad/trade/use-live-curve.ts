import { useCallback, useEffect, useSyncExternalStore } from "react";

import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { parseLaunchSummary } from "@blast/core/modules/launchpad-contract/discovery.ts";
import { coinKey, tabMarketStream, type MarketTrade } from "#web/components/launchpad/market-stream-hub.ts";
import { solidFresh } from "#web/components/launchpad/activity/solid-event.ts";
import { liveFreshness } from "#web/components/social/home/activity-hints.ts";
import { browserGapTimers, hintedGap, NEW_POSTS_POLL_MS, type FreshnessHint } from "#web/components/social/home/feed-freshness.ts";
import type { ActionState } from "../transaction/action-machine";
import type { TradeDirection } from "./curve-adapter";
import type { Controllers } from "./curve-trade-provider-model";
import type { PushedCurve } from "./curve-read";
import type { CurveTradeSession } from "./CurveTradeProvider";
import { PUSHED_SETTLE_MS } from "./use-curve-reads";

/** A node that never answers must not hold up every read after it. */
const READ_TIMEOUT_MS = 10_000;
/** The least time between two reads. They go from the browser to a Sui node, never to our origin, so a trade shows within about a second. */
export const CURVE_MIN_GAP_MS = 1_000;
/** Tabs told of one trade ask the node over this long, not all at once. */
const CURVE_SPREAD_MS = 250;
/** A node can answer from before the trade it was asked about: the last trade told is looked for once more after this long. */
export const CURVE_SECOND_LOOK_MS = 3_000;
/** A node that failed is left alone this long, however many trades are told. */
export const CURVE_REST_MS = 5_000;

/** A busy coin's pushed prices are drawn at most this often, the newest last. */
const CURVE_DRAW_MS = 200;
/** A trade's hint can come just before the trade itself. Where the page streams this coin's trades, the hint waits this long for it. */
const CURVE_ARRIVE_MS = 300;
/** Once no trade has come for this long, the node is asked once to confirm the price the last one left. */
const CURVE_CONFIRM_MS = PUSHED_SETTLE_MS + 100;

/** The curve a live trade left, or null when its frame does not say, the curve closed with it, or it is not one of now. */
export function pushedCurve(frame: MarketTrade, launchId: string): PushedCurve | null {
  if (frame.poolKey !== `blast_curve:${launchId}` || frame.historical || !solidFresh(frame.trade.timestampMs, Date.now())) return null;
  try {
    const { poolKey, lifecycle, economics: { inputs } } = parseLaunchSummary(frame.summary);
    if (poolKey !== frame.poolKey || lifecycle !== "live" || inputs.memeReserve === null || inputs.quoteReserve === null) return null;
    return { launchId, cursor: frame.trade.cursor, memeReserve: inputs.memeReserve, realQuoteReserve: inputs.quoteReserve, pendingBurn: inputs.pendingBurnTotal };
  } catch {
    return null;
  }
}

/** The phases with no trade under way. From a review until the end of a trade, the number on screen is the one agreed to. */
const PRICED_LIVE: ReadonlySet<ActionState<unknown>["phase"]> = new Set(["editing", "blocked", "rejected", "failed", "succeeded"]);

/** Whether this side shows a price that may still move: its amount is typed, and neither side has a trade under way. */
export function pricesLive({ buy, sell }: Controllers, direction: TradeDirection): boolean {
  const states = { buy: buy.getState(), sell: sell.getState() };
  return PRICED_LIVE.has(states.buy.phase) && PRICED_LIVE.has(states.sell.phase) && states[direction].input.amount.trim() !== "";
}

/**
 * Keeps the estimate on the curve as it is now, not as it was when the panel opened: other people's trades move it too.
 * Where the page streams this coin's trades, each one brings the curve it left, which shows at once; one read confirms it when the trades stop.
 * Otherwise, and where a trade came without it, the curve is read again, in place, within about a second of a trade of this coin that the live socket tells, and at
 * least every `NEW_POSTS_POLL_MS` without one, never twice within `CURVE_MIN_GAP_MS`. Nothing is read while the panel
 * (`shown`) or the tab is out of sight, no amount is typed, or a trade is under way; a read already out then is dropped.
 */
export function useLiveCurve({ curve, controllers, rereadCurve, pushCurve, curveReadAt, curveFailedAt }: CurveTradeSession, direction: TradeDirection, shown: boolean): void {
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
  const launchId = curve.status === "ok" ? curve.curve.launch.objectId : null;
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- The cleanup below ends the subscription, the gate, the timeout and the read.
  useEffect(() => {
    if (!shown || !live || coin === null || launchId === null) return;
    let reading: AbortController | null = null;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let again: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    // The last trade told, and the one already on its second look. Any trade may have been missed before the start.
    let told: FreshnessHint = { atMs: Date.now(), cause: "resync" };
    let second: FreshnessHint | undefined;
    let pushed: PushedCurve | null = null;
    let drawn: PushedCurve | null = null;
    let drawing: ReturnType<typeof setTimeout> | undefined;
    let confirming: ReturnType<typeof setTimeout> | undefined;
    let streaming = false;
    let arriving: ReturnType<typeof setTimeout> | undefined;
    function draw() {
      drawing = undefined;
      if (stopped || pushed === null || pushed === drawn || !pricesLive(controllers, direction)) return;
      drawn = pushed;
      pushCurve(pushed);
      drawing = setTimeout(draw, CURVE_DRAW_MS);
      clearTimeout(confirming);
      confirming = setTimeout(confirm, CURVE_CONFIRM_MS);
    }
    function confirm() {
      // A read already out may have been asked too early to confirm it.
      if (reading) {
        confirming = setTimeout(confirm, CURVE_DRAW_MS);
        return;
      }
      // A trade told without its curve keeps its own second look.
      if (told.cause !== "hint" || brought(told)) told = second = { atMs: Date.now(), cause: "resync" };
      look(told);
    }
    /** The trade of this hint already brought its curve. */
    const brought = (hint?: FreshnessHint) => pushed !== null && hint?.cause === "hint" && hint.trade !== undefined && compareEventCursors(pushed.cursor, hint.trade.cursor) >= 0;
    const gate = hintedGap(CURVE_MIN_GAP_MS, browserGapTimers(), look, curveReadAt());
    function tell(hint?: FreshnessHint) {
      if (hint) told = hint;
      if (!streaming || hint?.cause !== "hint") return look(hint);
      if (arriving !== undefined) return;
      arriving = setTimeout(() => {
        arriving = undefined;
        look(told);
      }, CURVE_ARRIVE_MS);
    }
    function lookIn(ms: number) {
      clearTimeout(again);
      again = setTimeout(() => reading ? lookIn(CURVE_DRAW_MS) : tell(told), ms);
    }
    function look(hint?: FreshnessHint) {
      if (stopped || reading || brought(hint) || document.visibilityState === "hidden") return;
      const rest = curveFailedAt() + CURVE_REST_MS - Date.now();
      if (rest > 0) return lookIn(rest);
      if (!gate.admit(hint)) return;
      const asked = told;
      const read = new AbortController();
      timeout = setTimeout(() => read.abort(), READ_TIMEOUT_MS);
      reading = read;
      void rereadCurve(read.signal, () => !stopped && pricesLive(controllers, direction)).then(() => {
        clearTimeout(timeout);
        reading = null;
        if (stopped) return;
        // One notice can stand for several trades, so the last one told gets a second look.
        if (told !== asked) return tell(told);
        if (asked === second) return;
        second = asked;
        lookIn(CURVE_SECOND_LOOK_MS);
      });
    }
    look(told);
    const off = liveFreshness("curve-quote", NEW_POSTS_POLL_MS, (hint) => hint.cause !== "hint" || coinKey(hint.trade?.coinType) === coin, CURVE_SPREAD_MS).subscribe(tell);
    const stopTrades = tabMarketStream()?.observe(coin, {
      live: (_all, pools) => {
        streaming = pools?.get(`blast_curve:${launchId}`) === "live";
      },
      trade: (frame) => {
        const next = pushedCurve(frame, launchId);
        if (!next || (pushed && compareEventCursors(pushed.cursor, next.cursor) >= 0)) return;
        pushed = next;
        if (drawing === undefined) draw();
      },
    });
    return () => {
      stopped = true;
      off();
      stopTrades?.();
      clearTimeout(drawing);
      clearTimeout(confirming);
      clearTimeout(arriving);
      gate.cancel();
      clearTimeout(timeout);
      clearTimeout(again);
      reading?.abort();
    };
  }, [coin, controllers, curveFailedAt, curveReadAt, direction, launchId, live, pushCurve, rereadCurve, shown]);
}
