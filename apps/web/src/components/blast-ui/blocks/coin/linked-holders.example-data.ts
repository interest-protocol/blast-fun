import type { CoinLinks, HolderCluster, HolderLink, LinkedHolder } from "@blast/core/modules/launchpad-contract/links.ts";

/** Catalog data for the linked-holders blocks: holders falling off like a real coin, grouped as asked. */

const SUPPLY = 1_000_000_000_000_000n;
const address = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
const DIGEST = "8Lq3nTw9vXc2JbZp5RkHf7Ym4Ds1Ga6Ue2Wq9Nt3Hx5P";
const COIN = `${address(9)}::froggy::FROGGY`;

/** Groups among `count` holders (balances falling off like a real coin), one bundled wallet, then `dust` specks under 0.01%. */
export function linksFixture(groups: readonly (readonly number[])[], count = 80, dust = 0): CoinLinks {
  const cluster = new Map(groups.flatMap((members, id) => members.map((member) => [member, id] as const)));
  const holders: LinkedHolder[] = Array.from({ length: count + dust }, (_, index) => {
    const balance = index < count ? SUPPLY / BigInt(12 + index * 3) : SUPPLY / 1_000_000n;
    return { address: address(index + 1), balance, shareBps: (balance * 10_000n) / SUPPLY, cluster: cluster.get(index) ?? null, bundled: index === 4, funder: null, service: null };
  });
  const clusters: HolderCluster[] = groups.map((members, id) => {
    const balance = members.reduce((sum, member) => sum + holders[member]!.balance, 0n);
    return {
      id, members: members.map((member) => holders[member]!.address), balance, shareBps: (balance * 10_000n) / SUPPLY, grade: "strong",
      boughtMeme: balance + balance / 4n, boughtQuote: 2_100_000_000_000n, soldMeme: balance / 4n, soldBps: 2_000n,
    };
  });
  const links: HolderLink[] = groups.flatMap((members) => members.slice(1).map((member, at): HolderLink => ({
    kind: at % 3 === 0 ? "transfer" : at % 3 === 1 ? "gas" : "sent_for",
    from: holders[members[0]!]!.address, to: holders[member]!.address, count: 1 + at, coinType: COIN,
    amount: at % 3 === 1 ? 0n : holders[member]!.balance,
    first: { digest: at % 3 === 0 ? null : DIGEST, checkpoint: 326_100_050 + at, txSlot: 7, timestampMs: null },
    last: { digest: DIGEST, checkpoint: 326_100_410 + at, txSlot: 3, timestampMs: 1_790_200_000_000 + at * 3_600_000 },
  })));
  const linked = clusters.reduce((sum, row) => sum + row.balance, 0n);
  return {
    coin: COIN, liveSupply: SUPPLY, linkedShareBps: (linked * 10_000n) / SUPPLY, holders, clusters, links, checkpoint: 326_274_009, timestampMs: 1_790_235_061_218,
    possibleShareBps: null, possibleWallets: null, serviceShareBps: null, mediumGroups: [], inflows: [], inflowsTruncated: false, coins: new Map(), history: null, balanceHistory: null,
  };
}

export const LINKED_UNITS = { symbol: "FROGGY", decimals: 6 } as const;
/** The catalog's dev: a member of the largest group. */
export const LINKED_DEV = address(1);

/** SuiNS names the screen would have resolved for a few linked wallets (the rest show short addresses). */
export const LINKED_NAMES: ReadonlyMap<string, string> = new Map([[address(1), "crypt-willie.sui"], [address(4), "boogie.sui"]]);
