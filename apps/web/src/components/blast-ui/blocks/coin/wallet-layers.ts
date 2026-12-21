import type { CoinLinks, HolderLink, LinkLeg, LinkProof } from "@blast/core/modules/launchpad-contract/links.ts";
import { burnAddress, reciprocalPairs } from "./wallet-connections.ts";

export type Depth = "0" | "1" | "2";
export type Layers = Readonly<{ funding: Depth; sent: Depth }>;
export const DEFAULT_LAYERS: Layers = { funding: "1", sent: "0" };
export const WALLET_LAYERS: Layers = { funding: "1", sent: "1" };
export type Flow = HolderLink & { observed?: boolean; firstFunding?: bigint };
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
    const aggregate = previous && previous.count > row.count ? previous : row;
    const funding = [previous, row].find(item => item?.kind === "funded");
    if (funding && aggregate.count > 1) seen.set(key, { ...aggregate, firstFunding: funding.amount });
    else if (funding) seen.set(key, funding);
    else seen.set(key, previous?.firstFunding !== undefined ? previous : aggregate);
  }
  return [...seen.values()];
}

function funded(row: Flow) {
  return row.kind === "funded" || row.firstFunding !== undefined;
}

export function sends(row: Flow) {
  return row.kind === "transfer" || row.kind === "asset_transfer" || row.kind === "funded";
}

/** Walk separately in each direction. A funder's other payees are not the selected wallet's recipients. */
function walk(tiers: Map<string, Tier>, roots: string[], rows: Flow[], upstream: boolean, depth: Depth) {
  const eligible = rows.filter(row => upstream ? funded(row) : sends(row));
  let frontier = new Set(roots);
  const direct = new Set<string>();
  for (let hop = 1; hop <= Number(depth); hop++) {
    const next = new Set(eligible.filter(row => frontier.has(upstream ? row.to : row.from)).map(row => upstream ? row.from : row.to));
    for (const end of next) {
      if (hop === 1 && tiers.get(end) !== 0) direct.add(end);
      if (Math.abs(tiers.get(end) ?? Infinity) > hop) tiers.set(end, (upstream ? -hop : hop) as Tier);
    }
    frontier = next;
  }
  return direct;
}

/** Tiers expand a view, never the reader's ownership or Bundle classifications. */
export function walletTrail(links: CoinLinks, base: readonly string[], layers: Layers, extra: readonly Flow[] = []) {
  const excluded = excludedWallets(links);
  const roots = [...new Set(base)].filter(address => !excluded.has(address) && !burnAddress(address));
  const rows = payments([...mapTransfers(links), ...extra], excluded);
  const tiers = new Map<string, Tier>(roots.map(address => [address, 0]));
  const funders = walk(tiers, roots, rows, true, layers.funding);
  const recipients = walk(tiers, roots, rows, false, layers.sent);
  const visible = rows.filter(row => tiers.has(row.from) && tiers.has(row.to));
  return { tiers, funders, recipients, members: [...tiers.keys()], rows: visible };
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

/** A displayed wallet may be on both paths. Follow both without duplicating its balance. */
export function secondHop(trail: Trail, layers: Layers, mapped: ReadonlySet<string>) {
  const prior = layers.funding === "2" ? [...trail.funders].filter(address => !mapped.has(address)) : [];
  const after = layers.sent === "2" ? [...trail.recipients] : [];
  return [
    ...prior.map(address => {
      const payments = trail.rows.filter(row => funded(row) && row.from === address && trail.tiers.get(row.to) === 0);
      return { address, upstream: true, before: Math.min(...payments.map(row => row.first.checkpoint)) };
    }),
    ...after.map(address => ({ address, upstream: false })),
  ];
}

/** Counts and figures on the closed row refer to the same set. Never request every group's missing balances. */
export function groupPreview(links: CoinLinks, members: readonly string[]) {
  const view = walletTrail(links, members, DEFAULT_LAYERS);
  return { ...view, ...trailBalances(links, view.members, new Map()) };
}

/** A wallet stays its own baseline. A mixed group separates reciprocal pairs from one-way additions. */
export function primaryHoldings(view: Trail & { balances: ReadonlyMap<string, bigint> }, group: boolean) {
  const roots = view.members.filter(address => view.tiers.get(address) === 0);
  const core = view.rows.filter(row => view.tiers.get(row.from) === 0 && view.tiers.get(row.to) === 0 && sends(row));
  const reciprocal = group ? new Set(core.filter(reciprocalPairs(core)).flatMap(row => [row.from, row.to])) : new Set<string>();
  const members = reciprocal.size ? [...reciprocal] : roots;
  let balance = 0n;
  for (const address of members) {
    const value = view.balances.get(address);
    if (value === undefined) return { count: members.length, strong: reciprocal.size > 0, balance: undefined };
    balance += value;
  }
  return { count: members.length, strong: reciprocal.size > 0, balance: members.length ? balance : undefined };
}

/** Show a continuous payment path first. Paging still reaches children of off-screen senders. */
export function orderRecipients(trail: Trail, members: string[], parents: string[]) {
  const available = new Set(members);
  const preferred = new Set<string>();
  const visible = new Set(parents);
  for (const address of parents) {
    const child = trail.rows.find(row => row.from === address && sends(row) && available.has(row.to) && !preferred.has(row.to));
    if (child) preferred.add(child.to);
  }
  for (const row of trail.rows) {
    if (visible.has(row.from) && sends(row) && available.has(row.to)) preferred.add(row.to);
  }
  return [...preferred, ...members.filter(address => !preferred.has(address))];
}
