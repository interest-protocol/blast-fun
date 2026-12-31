import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import type { DevCoin } from "./dev-coins.ts";
import { DevCoins, DevCoinsSkeleton } from "./DevCoins.tsx";

const NOW = Date.UTC(2026, 11, 30), DAY = 86_400_000;
const coin = (n: number, symbol: string, days: number, more: Partial<DevCoin>): DevCoin => ({
  coinType: `0x${String(n).padStart(64, "0")}::${symbol.toLowerCase()}::${symbol}`, symbol, iconUrl: null, launchedMs: NOW - days * DAY, graduated: false,
  capUsd: null, highUsd: null, bag: null, soldBps: null, lastSellMs: null, ...more,
});
const ROWS: readonly DevCoin[] = [
  coin(1, "NAP", 34, { graduated: true, capUsd: "412000", highUsd: "1100000", bag: "holds" }),
  coin(2, "FROGE", 61, { capUsd: "3100", highUsd: "18000", bag: "sold_all", lastSellMs: NOW - 60.5 * DAY }),
  coin(3, "BEANS", 95, { capUsd: "2400", highUsd: "9600", bag: "sold_part", soldBps: 4_444 }),
  coin(4, "LONGESTTICKEREVERMADE", 400, { capUsd: "1204110000", highUsd: "2204110000", bag: "sold_all" }),
  coin(5, "QUIET", 2, {}),
];

const examples: KitExample[] = [
  { id: "dev-coins", title: "A dev’s other coins: how far each got, and whether they stayed", frame: "both", render: () => <DevCoins rows={ROWS} now={NOW} /> },
  { id: "dev-coins-pending", title: "On their way", frame: "both", render: () => <DevCoinsSkeleton /> },
];

export default examples;
