import type { CoinLinks, HolderCluster, HolderLink, LinkedHolder } from "@blast/core/modules/launchpad-contract/links.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
import { LinkedHolders } from "./LinkedHolders.tsx";

const SUPPLY = 1_000_000_000_000_000n;
const address = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const DIGEST = "8Lq3nTw9vXc2JbZp5RkHf7Ym4Ds1Ga6Ue2Wq9Nt3Hx5P";

/** Three clusters among 80 holders (balances falling off like a real coin), one bundled wallet. */
function fixture(groups: readonly (readonly number[])[], count = 80): CoinLinks {
  const cluster = new Map(groups.flatMap((members, id) => members.map((member) => [member, id] as const)));
  const holders: LinkedHolder[] = Array.from({ length: count }, (_, index) => {
    const balance = SUPPLY / BigInt(12 + index * 3);
    return { address: address(index + 1), balance, shareBps: (balance * 10_000n) / SUPPLY, cluster: cluster.get(index) ?? null, bundled: index === 4 };
  });
  const clusters: HolderCluster[] = groups.map((members, id) => {
    const balance = members.reduce((sum, member) => sum + holders[member]!.balance, 0n);
    return {
      id, members: members.map((member) => holders[member]!.address), balance, shareBps: (balance * 10_000n) / SUPPLY,
      boughtMeme: balance + balance / 4n, boughtQuote: 2_100_000_000_000n, soldMeme: balance / 4n, soldBps: 2_000n,
    };
  });
  const links: HolderLink[] = groups.flatMap((members) => members.slice(1).map((member, at): HolderLink => ({
    kind: at % 3 === 0 ? "transfer" : at % 3 === 1 ? "gas" : "sent_for",
    from: holders[members[0]!]!.address, to: holders[member]!.address, count: 1 + at,
    amount: at % 3 === 1 ? 0n : holders[member]!.balance,
    first: { digest: at % 3 === 0 ? null : DIGEST, checkpoint: 326_100_050 + at, txSlot: 7 },
    last: { digest: DIGEST, checkpoint: 326_100_410 + at, txSlot: 3 },
  })));
  const linked = clusters.reduce((sum, row) => sum + row.balance, 0n);
  return { coin: `${address(9)}::froggy::FROGGY`, liveSupply: SUPPLY, linkedShareBps: (linked * 10_000n) / SUPPLY, holders, clusters, links, checkpoint: 326_274_009, timestampMs: 1_790_235_061_218 };
}

const units = { symbol: "FROGGY", decimals: 6 };

const examples: KitExample[] = [
  { id: "linked-holders-clusters", title: "Three clusters of possibly linked wallets", frame: "both", render: () => <LinkedHolders links={fixture([[0, 3, 7, 11], [1, 4, 19], [6, 30]])} units={units} updatedAt={Date.now() - 12_000} /> },
  { id: "linked-holders-small", title: "One small cluster", frame: "both", render: () => <LinkedHolders links={fixture([[40, 55]])} units={units} /> },
  { id: "linked-holders-none", title: "No linked wallets", frame: "both", render: () => <LinkedHolders links={fixture([], 30)} units={units} /> },
];

export default examples;
