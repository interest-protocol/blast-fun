import type { CoinLinks, HolderCluster, HolderLink, LinkedHolder, LinkProof, MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { LinksRead } from "./linked-holders.ts";
import { dayNumber } from "./map-days.ts";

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
    possibleShareBps: null, possibleWallets: null, serviceShareBps: null, mediumGroups: [], inflows: [], inflowsTruncated: false, linksOmitted: 0, mediumGroupsOmitted: 0, coins: new Map(), history: null, balanceHistory: null, pastFromMs: null,
  };
}

export const LINKED_UNITS = { symbol: "FROGGY", decimals: 6 } as const;
/** The catalog's dev: a member of the largest group. */
export const LINKED_DEV = address(1);
/** The dev of the crowded example. */
export const LINKED_CROWDED_DEV = address(12);

/** SuiNS names the screen would have resolved for a few linked wallets (the rest show short addresses). */
export const LINKED_NAMES: ReadonlyMap<string, string> = new Map([[address(1), "crypt-willie.sui"], [address(4), "boogie.sui"]]);

const USDC = `${address(0xdc)}::usdc::USDC`;
const DAY = 86_400_000;
const at = (checkpoint: number, timestampMs: number, digest: string | null = DIGEST): LinkProof => ({ digest, checkpoint, txSlot: digest ? null : 4, timestampMs });

/**
 * The engine's slice 2 answer over `linksFixture`: an exchange and a router among the holders, a swap
 * both ways in USDC and SUI, sponsored gas, a first funding, weaker ties around outside wallets, first
 * funders, transfers in from outside and the history crawl (`pending` > 0 while it reads).
 */
export function evidenceFixture({ groups = [[0, 3, 7, 11], [1, 4, 19]] as readonly (readonly number[])[], pending = 0, medium = true } = {}): CoinLinks {
  const base = linksFixture(groups);
  const now = base.timestampMs;
  const holders: LinkedHolder[] = base.holders.map((holder, index) => ({
    ...holder,
    service: index === 2 ? { kind: "exchange", name: "Binance" } : index === 9 ? { kind: "router", name: "Aggregator fees" } : null,
    funder: index === 5 || index === 8 || index === 0
      ? { address: address(0xf00 + (index === 0 ? 1 : 0)), isHolder: false, service: index === 0 ? { kind: "exchange", name: "Binance" } : null, coinType: SUI_COIN_TYPE, amount: 12_500_000_000n, digest: DIGEST, checkpoint: 300_000_000 + index, timestampMs: now - 40 * DAY }
      : null,
  }));
  const a = holders[groups[0]?.[0] ?? 0]!.address;
  const b = holders[groups[0]?.[1] ?? 3]!.address;
  const extra: HolderLink[] = groups.length === 0 ? [] : [
    { kind: "asset_transfer", from: a, to: b, count: 2, coinType: USDC, amount: 1_089_000_000n, first: at(310_000_001, now - 9 * DAY), last: at(310_000_900, now - 3 * DAY) },
    { kind: "asset_transfer", from: b, to: a, count: 1, coinType: SUI_COIN_TYPE, amount: 606_000_000_000n, first: at(310_000_500, now - 6 * DAY), last: at(310_000_500, now - 6 * DAY) },
    { kind: "sponsored", from: a, to: holders[groups[0]?.[2] ?? 7]!.address, count: 4, coinType: SUI_COIN_TYPE, amount: 2_700_000n, first: at(311_000_000, now - 2 * DAY), last: at(311_000_300, now - DAY) },
  ];
  const leg = (from: number | string, to: number | string, coinType: string, amount: bigint, days: number) => ({
    from: typeof from === "number" ? holders[from]!.address : from, to: typeof to === "number" ? holders[to]!.address : to,
    coinType, amount, digest: DIGEST, checkpoint: 309_000_000 + days, txSlot: null, timestampMs: now - days * DAY,
  });
  const outside = address(0xf00);
  const mediumGroups: MediumGroup[] = medium ? [
    { id: 0, relation: "same_funder", via: outside, coinType: SUI_COIN_TYPE, members: [holders[5]!.address, holders[8]!.address], balance: holders[5]!.balance + holders[8]!.balance,
      shareBps: ((holders[5]!.balance + holders[8]!.balance) * 10_000n) / base.liveSupply, proofs: [leg(outside, 5, SUI_COIN_TYPE, 12_500_000_000n, 40), leg(outside, 8, SUI_COIN_TYPE, 12_500_000_000n, 39)] },
    { id: 1, relation: "received_from", via: address(0xabc), coinType: base.coin, members: [holders[12]!.address, holders[14]!.address, holders[21]!.address],
      balance: holders[12]!.balance + holders[14]!.balance + holders[21]!.balance,
      shareBps: ((holders[12]!.balance + holders[14]!.balance + holders[21]!.balance) * 10_000n) / base.liveSupply,
      proofs: [12, 14, 21].map((to, index) => leg(address(0xabc), to, base.coin, holders[to]!.balance, 12 - index)) },
    { id: 2, relation: "one_way_transfer", via: holders[16]!.address, coinType: USDC, members: [holders[16]!.address, holders[25]!.address],
      balance: holders[16]!.balance + holders[25]!.balance, shareBps: ((holders[16]!.balance + holders[25]!.balance) * 10_000n) / base.liveSupply,
      proofs: [leg(16, 25, USDC, 250_000_000n, 5)] },
    // A busy wallet: the engine sends one group per neighbour; the map reads them as one tie.
    ...[33, 35, 40, 44, 47].map((other, index): MediumGroup => ({
      id: 3 + index, relation: "busy_holder", via: holders[30]!.address, coinType: base.coin, members: [holders[30]!.address, holders[other]!.address],
      balance: holders[30]!.balance + holders[other]!.balance, shareBps: ((holders[30]!.balance + holders[other]!.balance) * 10_000n) / base.liveSupply,
      proofs: [leg(30, other, base.coin, holders[other]!.balance / 3n, 7 + index)],
    })),
  ] : [];
  const tied = new Set([...base.clusters.flatMap((cluster) => cluster.members), ...mediumGroups.flatMap((group) => group.members)]);
  const possible = holders.filter((holder) => tied.has(holder.address)).reduce((sum, holder) => sum + holder.balance, 0n);
  const services = holders.filter((holder) => holder.service).reduce((sum, holder) => sum + holder.balance, 0n);
  return {
    ...base, holders, links: [...base.links, ...extra], mediumGroups,
    possibleShareBps: (possible * 10_000n) / base.liveSupply, possibleWallets: tied.size, serviceShareBps: (services * 10_000n) / base.liveSupply,
    inflows: [
      { from: address(0xabc), fromService: null, to: holders[12]!.address, count: 2, amount: holders[12]!.balance, first: at(309_000_010, now - 12 * DAY), last: at(309_000_020, now - 11 * DAY) },
      { from: holders[2]!.address, fromService: { kind: "exchange", name: "Binance" }, to: holders[5]!.address, count: 1, amount: holders[5]!.balance / 2n, first: at(309_100_000, now - 8 * DAY), last: at(309_100_000, now - 8 * DAY) },
      { from: address(0xdef), fromService: null, to: holders[groups[0]?.[1] ?? 3]!.address, count: 3, amount: 5_000_000_000_000n, first: at(309_200_000, now - 20 * DAY), last: at(309_300_000, now - 4 * DAY) },
    ],
    coins: new Map([[USDC, { symbol: "USDC", decimals: 6 }], [SUI_COIN_TYPE, { symbol: "SUI", decimals: 9 }]]),
    // As the engine sends it: `watched` leaves out the wallets still waiting to be read.
    history: { watched: holders.length - pending, complete: holders.length - pending - 6, partial: 6, pending, asOfMs: now - 5 * 3_600_000 },
    balanceHistory: "full",
  };
}

/** Shares of supply in millionths, base 36, largest first: the shape of a graduated coin with 200 mapped holders. */
const CROWD = `zfm wcq v2i tpk sae hau h15 gmj g0c dwj dcb d2a chc bsp ad3 a1t 9yr 9nt 96s 94s 8c1 88y 88c 83s 7n5 70g 6uw 6j9 6cz 6b2 5yj 5bh 5ae 57h 561 53m 4vu 4uy
 3wi 3vn 3od 3js 3h6 3gf 3cq 3bd 3ab 34i 30m 2ya 2ts 2iz 2c6 2bv 2b8 278 1xu 1vj 1ub 1qt 1pl 1aj 1aa 182 16b z1 w8 uc t2 q2 pq or nj n7 kd k2 jd gs g8 fp ej d9 cx c7 bx bo aw 9y 9r 9o 9i 9d 99
 94 90 87 7v 6f 61 5i 5h 5b 4k 4k 48 45 3a 3a 35 33 2z 2w 2n 2k 2a 28 26 26 22 1y 1r 1n 1n 1d 1c 18 17 17 15 12 12 y x v u u r r o k k k i h g g g d c c b a 9 9 8 7 7 7 7 6 6 5 5 5 4 4 4 4 4
 3 3 3 3 3 3 3 2 2 2 2 2 2 2 2 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1 1`.trim().split(/\s+/).map((share) => BigInt(Number.parseInt(share, 36)));

/** A busy coin: 200 holders, ten groups from two wallets to six, an exchange, a router and payments both ways. */
export function crowdedFixture(): CoinLinks {
  const groups: readonly (readonly [members: readonly number[], soldBps: bigint])[] = [
    [[1, 46], 494n], [[11, 23, 43, 62, 131, 144], 1_114n], [[10, 37], 2_471n], [[25, 53, 63], 674n], [[26, 59], 0n],
    [[41, 89, 92], 3_567n], [[40, 193], 0n], [[187, 51], 6_317n], [[72, 127], 0n], [[153, 195], 9_978n]];
  const pairs: readonly (readonly [from: number, to: number])[] = [[11, 62], [59, 26], [26, 59], [127, 72], [10, 37], [37, 10], [53, 25], [25, 53], [63, 53], [53, 63],
    [62, 11], [89, 41], [41, 89], [153, 195], [41, 92], [11, 23], [1, 46], [187, 51], [131, 11], [193, 40], [43, 144], [63, 25], [62, 43]];
  const base = linksFixture(groups.map(([members]) => members), CROWD.length);
  const holders = base.holders.map((holder, index): LinkedHolder => {
    const balance = (SUPPLY * CROWD[index]!) / 1_000_000n;
    return { ...holder, balance, shareBps: (balance * 10_000n) / SUPPLY, bundled: false, service: index === 0 ? { kind: "exchange", name: "Binance" } : index === 80 ? { kind: "router", name: "Aggregator fees" } : null };
  });
  const clusters = base.clusters.map((cluster, id): HolderCluster => {
    const balance = groups[id]![0].reduce((sum, member) => sum + holders[member]!.balance, 0n);
    return { ...cluster, balance, shareBps: (balance * 10_000n) / SUPPLY, soldBps: groups[id]![1] };
  });
  const links = pairs.map(([from, to], index): HolderLink => ({ ...base.links[0]!, from: holders[from]!.address, to: holders[to]!.address, amount: holders[to]!.balance / 2n + BigInt(index + 1) }));
  const linked = clusters.reduce((sum, { balance }) => sum + balance, 0n);
  return { ...base, holders, clusters, links, linkedShareBps: (linked * 10_000n) / SUPPLY, serviceShareBps: holders[0]!.shareBps + holders[80]!.shareBps };
}

/** An old presale: holders listed, no transfer history to read. */
export function presaleNoHistoryFixture(): CoinLinks {
  return { ...linksFixture([], 24), balanceHistory: "none", history: { watched: 0, complete: 0, partial: 0, pending: 0, asOfMs: null } };
}

/** A fixed read time, so the server and client renders agree. */
const READ_AT = 1_790_235_049_218;
const retry = () => undefined;
const repeated = linksFixture([[6, 10]]);
/** The links read in each of its states. */
export const LINKED_READS = {
  answered: { links: linksFixture([[0, 3, 7, 11], [1, 4, 19], [6, 30]]), updatedAt: READ_AT, pending: false, failed: false, retry },
  small: { links: { ...repeated, links: repeated.links.map(row => ({ ...row, count: 2 })) }, updatedAt: READ_AT, pending: false, failed: false, retry },
  none: { links: linksFixture([], 30), updatedAt: READ_AT, pending: false, failed: false, retry },
  empty: { links: { ...linksFixture([]), holders: [] }, updatedAt: READ_AT, pending: false, failed: false, retry },
  loading: { links: null, updatedAt: null, pending: true, failed: false, retry },
  failed: { links: null, updatedAt: null, pending: false, failed: true, retry },
  uncovered: { links: null, updatedAt: READ_AT, pending: false, failed: false, uncovered: true, retry },
} as const satisfies Record<string, LinksRead>;

/** Six weeks of past days that end the day before the fixtures' own. */
const LAST_DAY = dayNumber(linksFixture([]).timestampMs) - 1;
export const LINKED_DAYS = { first: LAST_DAY - 42, last: LAST_DAY } as const;

/** The map when `day` ended: fewer holders and groups the further back it is. */
export function pastFixture(day: number): CoinLinks {
  const back = LAST_DAY - day;
  const links = linksFixture(back > 20 ? [[2, 5]] : [[1, 5, 9], [2, 6]], Math.max(6, 70 - back));
  return { ...links, timestampMs: (day + 1) * DAY - 1 };
}
