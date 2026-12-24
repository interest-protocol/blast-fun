import type { KitExample } from "../../kit/catalog/example.ts";
import { rankPoolSwaps } from "./pool-traders.ts";
import { PoolTraders } from "./PoolTraders.tsx";

const actor = { type: "address", address: "0x" + "1".repeat(64), short: "0x1111…1111" } as const;
const rows = [{ key: actor.address, actor, count: 8, bought: { n: 5428n, scale: 0 }, sold: { n: 50n, scale: 0 }, total: { n: 5478n, scale: 0 } }];
const swaps = rankPoolSwaps([
  { actor: "0xe1ea" + "0".repeat(56) + "1fec", kind: "venue_buy", usd: "26.18" },
  { actor: "0x35c3" + "0".repeat(56) + "a6e3", kind: "venue_sell", usd: "24.36" },
  { actor: actor.address, kind: "venue_buy", usd: "7.70" },
  { actor: actor.address, kind: "venue_sell", usd: "2.03" },
]);
const examples: KitExample[] = [
  { id: "coin-pool-traders", title: "Volume by trader", frame: "both", render: () => <PoolTraders rows={rows} /> },
  { id: "coin-pool-swaps", title: "Listed pool swaps", frame: "both", render: () => <PoolTraders rows={swaps} swapCount={4} /> },
  { id: "coin-pool-partial", title: "Recent volume", frame: "both", render: () => <PoolTraders rows={rows} partial /> },
  { id: "coin-pool-pending", title: "Top traders on their way, in a row's own columns", frame: "both", render: () => <PoolTraders rows={[]} pending /> },
];
export default examples;
