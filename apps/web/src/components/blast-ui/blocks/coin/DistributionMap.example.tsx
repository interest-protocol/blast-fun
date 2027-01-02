import type { CoinDistributions } from "@blast/core/modules/launchpad-contract/distributions.ts";
import type { KitExample } from "../../kit/catalog/example.ts";
import { CurrentHolderMap, DistributionMap } from "./DistributionMap.tsx";
import { LINKED_UNITS } from "./linked-holders.example-data.ts";


/** One counted holder, as Blast's own holders read answers it. */
export const holder = {
  actor: { type: "address", address: `0x${"a".repeat(64)}`, short: "0xaaaa…aaaa" },
  balance: "1000", share_bps: 500, value_usd: "1200.00", average_buy_usd: "0.0000482", average_entry_usd: "0.0000482", why: null,
  basis_usd: "400.00", basis_complete: true, pnl_usd: "800.00", pnl_multiple: "3.0000",
} as const;

const address = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const positions = Array.from({ length: 40 }, (_, i) => ({
  address: address(i + 1), balance: i < 10 ? 200_000_000n : i === 38 ? 0n : 100_000_000n,
  service: i === 39 ? { name: "Example router", kind: "router" as const } : null,
}));
const send = (count: number, checkpoint: number) => ({
  checkpoint, txSlot: 1, timestampMs: 1790235049000, digest: null, zeroAddressAmount: 0n,
  recipients: positions.slice(0, count).map(({ address }) => ({ address, amount: 100_000_000n })),
});
const sample: CoinDistributions = {
  coin: address(100) + "::froggy::FROGGY", checkpoint: 100, timestampMs: 1790235050000,
  originalSupply: 20_000_000_000n, liveSupply: 20_000_000_000n,
  coverage: { status: "bounded", reason: null, holdersChecked: 38, changesPerHolder: 64, firstCheckpoint: 1, lastCheckpoint: 99 },
  sources: [{ address: address(99), balance: 0n, transfers: [send(10, 70), send(40, 50)] }],
  positions,
};
const partial: CoinDistributions = {
  ...sample, coverage: { ...sample.coverage, status: "partial", reason: "candidate_limit" },
  sources: [...sample.sources, { address: address(98), balance: 5_000_000n, transfers: [send(6, 90)] }],
};
const balances = positions.filter(row => row.balance > 0n).map(row => ({
  ...holder,
  actor: { type: "address" as const, address: row.address, short: "0x0000…" + row.address.slice(-4) },
  balance: row.balance.toString(), share_bps: Number(row.balance * 10000n / sample.originalSupply),
  service: row.service ?? undefined,
}));
const examples: KitExample[] = [
  { id: "current-holder-map", title: "Current balances without link or transfer history", frame: "both",
    render: () => <CurrentHolderMap holders={balances} units={LINKED_UNITS} /> },
  { id: "distribution-map-repeats", title: "Repeat recipients, one service and an empty wallet", frame: "both",
    render: () => <DistributionMap snapshot={sample} units={LINKED_UNITS} dev={address(99)} namesActive={false} /> },
  { id: "distribution-map-partial", title: "Overlapping sources and limited history", frame: "both",
    render: () => <DistributionMap snapshot={partial} units={LINKED_UNITS} dev={null} namesActive={false} /> },
];
export default examples;
