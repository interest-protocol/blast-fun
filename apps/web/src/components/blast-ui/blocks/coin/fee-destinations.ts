import type { LaunchRewards, Pair } from "@blast/core/modules/launchpad-contract/rewards.ts";

/** Each column is one asset. Claims and buybacks spend earlier allocations and never add to fees. */
export function feeDestinations(rewards: LaunchRewards, asset: keyof Pair) {
  // On graduation the launch balance also receives the mint allocation and graduation proceeds.
  // Never mix that balance into the pool's trading fees.
  const { vault } = rewards;
  const { creator, protocol, partner } = vault ?? rewards;
  const pool = vault?.returned;
  const rows = [
    { key: "creator", label: "Creator", amount: creator[asset].accrued },
    { key: "holders", label: "Holders", amount: pool?.rewards[asset] ?? 0n },
    { key: "burn", label: "Buyback & burn", amount: pool?.burn[asset] ?? 0n },
    { key: "liquidity", label: "Auto liquidity", amount: pool?.autoLp[asset] ?? 0n },
    { key: "recipients", label: "Other recipients", amount: pool?.recipients[asset] ?? 0n },
    { key: "blast", label: partner ? "Blast & partner" : "Blast",
      amount: vault ? vault.protocolCollected[asset] : protocol[asset].accrued },
  ].filter(row => row.amount > 0n);
  const total = vault?.collected[asset] ?? (creator[asset].accrued + protocol[asset].accrued);
  // A partial ledger must not turn a smaller sum into an apparently complete 100% split.
  if (rows.reduce((sum, row) => sum + row.amount, 0n) !== total) return null;
  let amount = 0n;
  let end = 0n;
  const parts = rows.map(row => {
    const start = end;
    amount += row.amount;
    end = (amount * 10_000n + total / 2n) / total;
    return { ...row, start: Number(start), width: Number(end - start), bps: (row.amount * 10_000n + total / 2n) / total };
  });
  return { total, parts };
}
