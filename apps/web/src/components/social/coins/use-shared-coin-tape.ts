import { useEffect, useRef, useState } from "react";

import type { ActivityRow } from "@blast/core/modules/launchpad-contract/activity.ts";
import { compareEventCursors } from "@blast/core/modules/launchpad-contract/cursor.ts";
import { COIN_SWAP_TAPE_LIMIT, type MarketCoinSwap } from "@blast/core/modules/launchpad-contract/market-stream.ts";
import { coreCoin, indexedPoolCoin } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { useFeelSound } from "#web/components/blast-feel/FeelProvider.tsx";
import { touchAudioDevice } from "#web/components/blast-feel/feel-sound-pref.ts";
import { blastUiRoot } from "#web/components/blast-ui/use-shell-prefs.ts";
import type { VenuePoolKey } from "#web/components/launchpad/activity/activity-live.ts";
import type { SolidCue } from "#web/components/launchpad/activity/SolidActivity.tsx";
import { solidFresh, solidLarge, solidNativeAmount } from "#web/components/launchpad/activity/solid-event.ts";
import { cursorCheckpoint, tabMarketStream, type CoinTapeCoverage } from "#web/components/launchpad/market-stream-hub.ts";
import { withLiveRows } from "./indexed-pool-live.ts";

export function coinSwapUnits(swap: MarketCoinSwap) {
  const quote = createQuoteOf(swap.quote_type) ?? coreCoin(swap.quote_type);
  return { quoteType: swap.quote_type, quoteSymbol: quote?.symbol ?? "", quoteDecimals: quote?.decimals ?? null };
}

export function coinSwapRow(swap: MarketCoinSwap): ActivityRow {
  return {
    position: swap.cursor,
    checkpoint: cursorCheckpoint(swap.cursor)!,
    timestampMs: swap.timestamp_ms,
    digest: swap.digest,
    kind: swap.side === "buy" ? "venue_buy" : "venue_sell",
    source: `${swap.venue}:0x${swap.pool_id.slice(2)}`,
    actor: swap.sender,
    lifecycle: null,
    amounts: { quote: BigInt(swap.quote_amount), meme: BigInt(swap.base_amount) },
    ...(swap.usd_value === null ? {} : { volumeUsd: swap.usd_value }),
  };
}

function solidCue(swap: MarketCoinSwap, fresh: boolean): SolidCue {
  const quote = coinSwapUnits(swap);
  return {
    cursor: swap.cursor,
    kind: swap.side,
    amount: solidNativeAmount(swap.quote_amount, quote.quoteDecimals, quote.quoteSymbol),
    venue: swap.venue,
    large: solidLarge(swap.usd_value),
    fresh,
  };
}

type Tape = Readonly<{
  coin: string;
  swaps: readonly MarketCoinSwap[];
  chartPool: VenuePoolKey;
  chartRows: readonly ActivityRow[];
  coverage: readonly [CoinTapeCoverage, ...CoinTapeCoverage[]];
  cue: SolidCue | null;
}>;
export type SharedCoinTape =
  | Readonly<{ data: Tape; live: boolean }>
  | Readonly<{ data: null; live: false }>;

export function coveredCheckpoint(span: CoinTapeCoverage, checkpoint: number): boolean {
  return span.fromCheckpoint <= checkpoint && checkpoint <= span.throughCheckpoint;
}

/** A retained shared cue and pinned history stay quiet during a source change. */
export function latestCoinTapeCue(tape: SharedCoinTape, history: SolidCue | null, pinned: SolidCue | null): SolidCue | null {
  const retained = tape.data?.cue;
  let latest = retained && (tape.live ? retained : { ...retained, fresh: false });
  for (const candidate of [tape.live ? null : pinned, history]) {
    if (!candidate) continue;
    const checkpoint = cursorCheckpoint(candidate.cursor);
    if (checkpoint === null || (tape.live && checkpoint >= tape.data.coverage[0].fromCheckpoint)) continue;
    if (tape.data?.coverage.some((span) => coveredCheckpoint(span, checkpoint))) continue;
    if (!latest || compareEventCursors(latest.cursor, candidate.cursor) < 0) latest = candidate;
  }
  return latest ?? null;
}

/** One subscription drives the quiet recent list and the single foreground cue. */
export function useSharedCoinTape(coin: string, chartPool: VenuePoolKey, enabled: boolean): SharedCoinTape {
  const [tape, setTape] = useState<Tape | null>(null);
  const [readyCoin, setReadyCoin] = useState<string | null>(null);
  const sounded = useRef<{ coin: string; cursor: string } | null>(null);
  const { play } = useFeelSound();
  useEffect(() => {
    const hub = enabled && indexedPoolCoin(coin) ? tabMarketStream() : null;
    if (!hub) return;
    let visibleSince = Date.now();
    const visibility = () => { visibleSince = Date.now(); };
    document.addEventListener("visibilitychange", visibility);
    const subscription = hub.subscribe({
      pools: [], swapCoin: coin, expected: null,
      listener: {
        state: (state) => setReadyCoin(state === "live" ? coin : null),
        coinTape: (swaps, arrival, { fromCheckpoint, throughCheckpoint }) => {
          const fresh = arrival !== null && arrival.timestamp_ms >= visibleSince && !document.hidden && solidFresh(arrival.timestamp_ms, Date.now());
          setTape((prior) => {
            const preceding = prior?.coin === coin && prior.chartPool === chartPool ? prior : null;
            const earlier = preceding?.swaps.filter((swap) => cursorCheckpoint(swap.cursor)! < fromCheckpoint)
              .slice(0, COIN_SWAP_TAPE_LIMIT - swaps.length) ?? [];
            const checkpoints = earlier.map((swap) => cursorCheckpoint(swap.cursor)!);
            // Keep the earlier spans represented in the tape so pinned aliases stay excluded across gaps.
            const priorCoverage = preceding?.coverage
              .filter((span) => checkpoints.some((checkpoint) => coveredCheckpoint(span, checkpoint)))
              .map((span) => ({ ...span, throughCheckpoint: Math.min(span.throughCheckpoint, fromCheckpoint - 1) })) ?? [];
            const recent = [...swaps, ...earlier];
            const retainedChartRows = preceding?.chartRows ?? [];
            const newChartRows = swaps.filter((swap) =>
              `${swap.venue}:${swap.pool_id}` === chartPool &&
              !retainedChartRows.some((row) => row.position === swap.cursor),
            ).map(coinSwapRow);
            return {
              coin, coverage: [{ fromCheckpoint, throughCheckpoint }, ...priorCoverage], swaps: recent,
              chartPool, chartRows: newChartRows.length ? withLiveRows(retainedChartRows, newChartRows) : retainedChartRows,
              cue: recent[0] ? solidCue(recent[0], fresh) : null,
            };
          });
        },
      },
    });
    return () => {
      subscription.stop();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [coin, chartPool, enabled]);

  const live = enabled && readyCoin === coin;
  const current = tape?.coin === coin && tape.chartPool === chartPool ? tape : null;
  const cue = current?.cue ?? null;
  useEffect(() => {
    if (!live || !cue?.fresh || document.hidden) return;
    if (sounded.current?.coin === coin && compareEventCursors(sounded.current.cursor, cue.cursor) >= 0) return;
    // A render can coalesce a burst into one pill update. Play only the presented cue.
    sounded.current = { coin, cursor: cue.cursor };
    const frame = requestAnimationFrame(() => {
      const large = cue.large && touchAudioDevice() && blastUiRoot()?.dataset.amounts !== "hidden";
      const kind = cue.kind === "sell" ? "curve-sell" : large ? "curve-big-buy" : "curve-buy";
      play({ kind });
    });
    const cancel = () => cancelAnimationFrame(frame);
    document.addEventListener("visibilitychange", cancel, { once: true });
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [coin, cue, live, play]);
  return current ? { data: current, live } : { data: null, live: false };
}
