import type { ExpectedDeployment } from "@blast/core/modules/launchpad-contract/provenance.ts";
import { POOL_KEY } from "@blast/core/modules/launchpad-contract/venues.ts";
import { type Trade, levelTape } from "#web/components/charts/kline/trade-levels.ts";
import { tabMarketStream, type MarketStreamHub } from "../market-stream-hub.ts";

/** `whales` keeps its own window: small trades never roll a whale off the chart. */
type Snapshot = Readonly<{ through: number; trades: readonly Trade[]; whales: readonly Trade[]; live: boolean }>;
const EMPTY: Snapshot = { through: 0, trades: [], whales: [], live: false };

/** A trade-only listener on the tab's existing pool. The Trades table can hide dust without changing this window. */
export function levelStream(pool: string | null, expected: ExpectedDeployment | null, hub: () => Pick<MarketStreamHub, "subscribe"> | null = tabMarketStream) {
  let current = EMPTY;
  return {
    snapshot: () => current,
    subscribe(notify: () => void) {
      if (!pool || !POOL_KEY.test(pool)) return () => {};
      const subscription = hub()?.subscribe({
        pools: [pool], expected,
        listener: {
          state(state) {
            if (current.live === (state === "live")) return;
            current = { ...current, live: state === "live" };
            notify();
          },
          fence(_, checkpoint) {
            if (checkpoint <= current.through) return;
            current = { ...current, through: checkpoint };
            notify();
          },
          trade(frame) {
            if (frame.poolKey !== pool || frame.checkpoint <= current.through) return;
            current = {
              ...current,
              trades: levelTape(current.trades, frame.trade),
              whales: frame.trade.whale ? levelTape(current.whales, frame.trade) : current.whales,
            };
            notify();
          },
        },
      });
      return () => subscription?.stop();
    },
  };
}
