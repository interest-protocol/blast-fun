import type { KitExample } from "../../kit/catalog/example.ts";
import { PoolTraders } from "./PoolTraders.tsx";

const actor = { type: "address", address: "0x" + "1".repeat(64), short: "0x1111…1111" } as const;
const rows = [{ key: actor.address, actor, count: 8, bought: { n: 5428n, scale: 0 }, sold: { n: 50n, scale: 0 }, total: { n: 5478n, scale: 0 } }];
const examples: KitExample[] = [
  { id: "coin-pool-traders", title: "Indexed volume", frame: "both", render: () => <PoolTraders rows={rows} /> },
  { id: "coin-pool-swaps", title: "Listed pool swaps", frame: "both", render: () => <PoolTraders rows={rows} swapCount={20} /> },
  { id: "coin-pool-partial", title: "Recent volume", frame: "both", render: () => <PoolTraders rows={rows} partial /> },
];
export default examples;
