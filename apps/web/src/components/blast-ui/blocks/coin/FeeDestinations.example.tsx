import type { LaunchRewards } from "@blast/core/modules/launchpad-contract/rewards.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
import { FeeExample } from "./FeeDestinations.example.client.tsx";

const units = { symbol: "AUG", memeDecimals: 6, quoteSymbol: "SUI", quoteDecimals: 9 };
const share = (accrued: bigint) => ({ accrued, outstanding: accrued, claimed: 0n });
const party = (meme: bigint, quote: bigint) => ({ meme: share(meme), quote: share(quote), sui: share(0n) });
const zero = { meme: 0n, quote: 0n };
const empty: LaunchRewards = {
  launchId: "aug", coin: "AUG", quote: "SUI", creator: party(0n, 0n), protocol: party(0n, 0n), vault: null, partner: null,
};
const curve = { ...empty, creator: party(0n, 2500000000n), protocol: party(0n, 2500000000n) };
const pool: LaunchRewards = {
  ...curve, vault: {
    vaultId: "pool", partner: null, collected: { meme: 100000000n, quote: 5000000000n },
    protocolCollected: { meme: 15000000n, quote: 750000000n },
    creator: party(30000000n, 1500000000n), protocol: party(15000000n, 750000000n),
    returned: { rewards: { meme: 40000000n, quote: 2000000000n }, burn: { meme: 15000000n, quote: 750000000n }, autoLp: zero, recipients: zero },
    deployed: { rewardsPublished: zero, autoLpAdded: zero, buyback: { memeBurned: 10000000n, quoteSpent: 360000000n } },
  },
};
const examples: KitExample[] = [
  { id: "coin-fees-fetching", title: "Loading totals", frame: "both", render: () => <FeeExample units={units} graduated /> },
  { id: "coin-fees-retry", title: "Retry totals", frame: "both", render: () => <FeeExample units={units} graduated canRetry /> },
  { id: "coin-fees-allocated", title: "Where fees went", frame: "both", render: () => <FeeExample rewards={pool} units={units} graduated /> },
  { id: "coin-fees-before-pool", title: "Curve only", frame: "both", render: () => <FeeExample rewards={curve} units={units} graduated={false} /> },
  { id: "coin-fees-waiting", title: "No trades yet", frame: "both", render: () => <FeeExample rewards={empty} units={units} graduated={false} /> },
  { id: "coin-fees-partial", title: "Pool read pending", frame: "both", render: () => <FeeExample rewards={curve} units={units} graduated /> },
  { id: "coin-fees-missing-unit", title: "Missing token precision", frame: "both", render: () => <FeeExample rewards={pool} units={{ ...units, memeDecimals: null }} graduated /> },
];
export default examples;
