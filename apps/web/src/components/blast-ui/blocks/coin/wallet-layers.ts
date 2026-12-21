import type { CoinLinks, HolderLink, LinkLeg, LinkProof } from "@blast/core/modules/launchpad-contract/links.ts";
import { burnAddress, reciprocalPairs } from "./wallet-connections.ts";

export type Depth = "0" | "1";
export type Layers = Readonly<{ funding: Depth; sent: Depth }>;
export const DEFAULT_LAYERS: Layers = { funding: "1", sent: "0" };
export const WALLET_LAYERS: Layers = { funding: "1", sent: "1" };
export type Flow = HolderLink & { observed?: boolean; firstFunding?: bigint };
export type Tier = -1 | 0 | 1;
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

/** Expand only the selected roots. Opening another wallet starts a new direct view. */
function directLinks(tiers: Map<string, Tier>, roots: Set<string>, rows: Flow[], upstream: boolean, depth: Depth) {
  const direct = new Set<string>();
  if (depth === "0") return direct;
  for (const row of rows) {
    if (upstream ? !funded(row) || !roots.has(row.to) : !sends(row) || !roots.has(row.from)) continue;
    const address = upstream ? row.from : row.to;
    if (roots.has(address)) continue;
    direct.add(address);
    if (!tiers.has(address)) tiers.set(address, upstream ? -1 : 1);
  }
  return direct;
}

/** Tiers expand a view, never the reader's ownership or Bundle classifications. */
export function walletTrail(links: CoinLinks, base: readonly string[], layers: Layers, extra: readonly Flow[] = []) {
  const excluded = excludedWallets(links);
  const roots = [...new Set(base)].filter(address => !excluded.has(address) && !burnAddress(address));
  const rows = payments([...mapTransfers(links), ...extra], excluded);
  const tiers = new Map<string, Tier>(roots.map(address => [address, 0]));
  const selected = new Set(roots);
  const funders = directLinks(tiers, selected, rows, true, layers.funding);
  const recipients = directLinks(tiers, selected, rows, false, layers.sent);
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

/** This filter changes presentation only. The full direct set still owns the balance total. */
export function keyWallets(view: Trail & { balances: ReadonlyMap<string, bigint> }, dev: string | null) {
  const both = reciprocalPairs(view.rows);
  const mutual = new Set<string>();
  for (const row of view.rows) {
    if (!both(row)) continue;
    if (view.tiers.get(row.from) === 0) mutual.add(row.to);
    if (view.tiers.get(row.to) === 0) mutual.add(row.from);
  }
  const members = view.members.filter(address => view.tiers.get(address) !== 1 || address === dev ||
    mutual.has(address) || (view.balances.get(address) ?? 0n) > 0n);
  const visible = new Set(members);
  const rows = view.rows.filter(row => visible.has(row.from) && visible.has(row.to));
  return { members, rows };
}

/** Order only the rendered rows. Keep query order and the full balance set stable.
 * Within a group, show senders before their recipients. Cycles retain input order. */
export function flowOrder({ members, tiers, rows }: Pick<Trail, "members" | "tiers" | "rows">) {
  const roots = members.filter(address => tiers.get(address) === 0);
  const incoming = new Map(roots.map(address => [address, 0]));
  const outgoing = new Map<string, string[]>();
  for (const row of rows) {
    if (!sends(row) || !incoming.has(row.from) || !incoming.has(row.to)) continue;
    const targets = outgoing.get(row.from) ?? [];
    targets.push(row.to);
    outgoing.set(row.from, targets);
    incoming.set(row.to, incoming.get(row.to)! + 1);
  }
  const queue = roots.filter(address => !incoming.get(address));
  for (const address of queue) {
    incoming.delete(address);
    for (const to of outgoing.get(address) ?? []) {
      const remaining = incoming.get(to)! - 1;
      incoming.set(to, remaining);
      if (!remaining) queue.push(to);
    }
  }
  const ordered = [...members.filter(a => tiers.get(a) === -1), ...queue, ...incoming.keys(),
    ...members.filter(a => tiers.get(a) === 1)];
  const rank = new Map(ordered.map((address, i) => [address, i]));
  return { members: ordered, rows: [...rows].sort((a, b) => rank.get(a.from)! - rank.get(b.from)!) };
}

/** A pair can have several receipts in different assets. Never present one as the whole amount. */
export function pairAmount(rows: readonly Flow[], row: Flow, format: (payment: Flow) => string) {
  if (rows.some(other => other !== row && other.from === row.from && other.to === row.to && sends(other))) return "Multiple";
  if (row.firstFunding !== undefined) return format({ ...row, amount: row.firstFunding });
  return row.count > 1 ? "Multiple" : format(row);
}
