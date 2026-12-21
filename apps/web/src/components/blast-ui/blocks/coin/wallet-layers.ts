import type { CoinLinks, HolderLink, LinkLeg, LinkProof } from "@blast/core/modules/launchpad-contract/links.ts";
import { burnAddress } from "./wallet-connections.ts";

export type Depth = "0" | "1" | "2";
export type Layers = Readonly<{ funding: Depth; sent: Depth }>;
export const DEFAULT_LAYERS: Layers = { funding: "1", sent: "0" };
export type Flow = HolderLink & { observed?: boolean };
export type Tier = -2 | -1 | 0 | 1 | 2;
export type Trail = ReturnType<typeof walletTrail>;

export function transfer(leg: LinkLeg): Flow {
  return { kind: "transfer", from: leg.from, to: leg.to, coinType: leg.coinType, amount: leg.amount, count: 1, first: leg, last: leg };
}

export function excludedWallets(links: CoinLinks) {
  const excluded = new Set<string>();
  for (const holder of links.holders) {
    if (holder.service) excluded.add(holder.address);
    if (holder.funder?.service) excluded.add(holder.funder.address);
  }
  for (const row of links.inflows) if (row.fromService) excluded.add(row.from);
  return excluded;
}

export function mapTransfers(links: CoinLinks): Flow[] {
  const rows: Flow[] = [...links.links];
  for (const holder of links.holders) {
    const source = holder.funder;
    if (!source) continue;
    const proof: LinkProof = { digest: source.digest, checkpoint: source.checkpoint, txSlot: null, timestampMs: source.timestampMs };
    rows.push({ kind: "funded", from: source.address, to: holder.address, amount: source.amount, coinType: source.coinType,
      count: 1, first: proof, last: proof });
  }
  for (const group of links.mediumGroups) {
    for (const leg of group.proofs) rows.push(transfer(leg));
  }
  for (const row of links.inflows) rows.push({ ...row, kind: "transfer", coinType: links.coin });
  return rows;
}

export function flowKey(row: Flow) {
  const at = row.first;
  return [row.from, row.to, row.coinType, at.digest ?? [at.checkpoint, at.txSlot].join("/")].join("|");
}

function payments(rows: readonly Flow[], excluded: Set<string>) {
  const seen = new Map<string, Flow>();
  for (const row of rows) {
    if (row.from === row.to || excluded.has(row.from) || excluded.has(row.to) || burnAddress(row.from) || burnAddress(row.to)) continue;
    const key = flowKey(row);
    const previous = seen.get(key);
    if (!previous || (row.kind === "funded" && !row.observed && previous.count === 1)) seen.set(key, row);
  }
  return [...seen.values()];
}

export function sends(row: Flow) {
  return row.kind === "transfer" || row.kind === "asset_transfer" || row.kind === "funded";
}

/** Walk separately in each direction. A funder's other payees are not the selected wallet's recipients. */
function walk(tiers: Map<string, Tier>, roots: string[], rows: Flow[], upstream: boolean, depth: Depth) {
  let frontier = new Set(roots);
  for (let hop = 1; hop <= Number(depth); hop++) {
    const next = new Set<string>();
    for (const row of rows) {
      if (upstream ? row.kind !== "funded" : !sends(row)) continue;
      const start = upstream ? row.to : row.from;
      const end = upstream ? row.from : row.to;
      if (!frontier.has(start)) continue;
      next.add(end);
      if (!tiers.has(end) || Math.abs(tiers.get(end)!) > hop) tiers.set(end, (upstream ? -hop : hop) as Tier);
    }
    frontier = next;
  }
}

/** Tiers expand a view, never the reader's ownership or Bundle classifications. */
export function walletTrail(links: CoinLinks, base: readonly string[], layers: Layers, extra: readonly Flow[] = []) {
  const excluded = excludedWallets(links);
  const roots = [...new Set(base)].filter(address => !excluded.has(address) && !burnAddress(address));
  const rows = payments([...mapTransfers(links), ...extra], excluded);
  const tiers = new Map<string, Tier>(roots.map(address => [address, 0]));
  walk(tiers, roots, rows, true, layers.funding);
  walk(tiers, roots, rows, false, layers.sent);
  const visible = rows.filter(row => tiers.has(row.from) && tiers.has(row.to));
  return { tiers, members: [...tiers.keys()], rows: visible };
}

export function trailBalances(links: CoinLinks, members: readonly string[], reads: ReadonlyMap<string, bigint>) {
  const mapped = new Map(links.holders.map(holder => [holder.address, holder.balance]));
  const balances = new Map<string, bigint>();
  let balance = 0n;
  for (const address of new Set(members)) {
    const value = mapped.get(address) ?? reads.get(address);
    if (value === undefined) continue;
    balances.set(address, value);
    balance += value;
  }
  return { balances, balance, missing: members.length - balances.size };
}
