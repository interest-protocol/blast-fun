import type { CoinLinks, HolderCluster, HolderLink, LinkProof, MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";

export function burnAddress(address: string) {
  return /^0x(?:0+|0*dead)$/i.test(address);
}

function pair(a: string, b: string) {
  return a < b ? a + "/" + b : b + "/" + a;
}

type Receipt = Pick<HolderLink, "from" | "to" | "first" | "count" | "kind">;
/** Which way the payments behind a group or tie ran. The evidence grade is another thing: a one-way payment can still group two wallets. */
type PaidWays = "One way" | "Both ways" | "Mixed" | "Limited history";

// A first funding can appear again as an asset transfer. Require two
// distinguishable transactions before calling that pair a repeat.
function distinct(a: LinkProof, b: LinkProof) {
  if (a.digest && b.digest) return a.digest !== b.digest;
  if (a.checkpoint !== b.checkpoint) return true;
  return a.txSlot !== null && b.txSlot !== null && a.txSlot !== b.txSlot;
}

function coordinated(link: Receipt) {
  return link.count > 1 || link.kind === "gas" || link.kind === "sponsored" || link.kind === "sent_for";
}

function directLegs(group: MediumGroup): Receipt[] {
  if (group.relation !== "one_way_transfer" && group.relation !== "unvalued_transfer") return [];
  const members = new Set(group.members);
  return group.proofs.filter(leg => members.has(leg.from) && members.has(leg.to))
    .map(first => ({ from: first.from, to: first.to, first, kind: "transfer", count: 1 }));
}

function strongerPairs(rows: readonly Receipt[]) {
  const seen = new Map<string, LinkProof[]>();
  const strong = new Map<string, Receipt>();
  for (const row of rows) {
    if (row.from === row.to || burnAddress(row.from) || burnAddress(row.to)) continue;
    const key = pair(row.from, row.to);
    const earlier = seen.get(key) ?? [];
    if (coordinated(row) || earlier.some(first => distinct(first, row.first))) strong.set(key, row);
    earlier.push(row.first);
    seen.set(key, earlier);
  }
  return strong;
}

/** The map describes direction. Repeated one-way sends alone never draw a return arrow. */
export function reciprocalPairs(rows: readonly Receipt[]) {
  const seen = new Map<string, Receipt[]>();
  const both = new Set<string>();
  for (const row of rows) {
    if (row.from === row.to || !["transfer", "asset_transfer", "funded"].includes(row.kind)) continue;
    const key = pair(row.from, row.to);
    const prior = seen.get(key) ?? [];
    if (prior.some(other => other.from === row.to && distinct(other.first, row.first))) both.add(key);
    prior.push(row);
    seen.set(key, prior);
  }
  return (row: Pick<Receipt, "from" | "to">) => both.has(pair(row.from, row.to));
}

export function paidWays(rows: readonly Receipt[]): PaidWays {
  const both = reciprocalPairs(rows);
  if (!rows.some(both)) return "One way";
  return rows.every(both) ? "Both ways" : "Mixed";
}

export function groupWays(group: HolderCluster | MediumGroup, evidence: readonly HolderLink[] = []): PaidWays {
  const rows = "grade" in group ? evidence : directLegs(group);
  if (!rows.length) return "grade" in group ? "Limited history" : "One way";
  return paidWays(rows);
}

/** Wallets joined by repeated or coordinated payments, and what they hold together. */
type Bundle = Readonly<{ wallets: number; members: readonly string[]; balance: bigint }>;

// Keep the map's full connected balances. For Bundle, walk only repeated
// or coordinated pairs. One weak bridge must never join two such sets.
function components(rows: readonly Receipt[], balances: Map<string, bigint>): Bundle[] {
  const sets = new Map<string, Set<string>>();
  for (const { from, to } of strongerPairs(rows).values()) {
    if (!balances.has(from) || !balances.has(to)) continue;
    const left = sets.get(from) ?? new Set([from]);
    const right = sets.get(to) ?? new Set([to]);
    if (left === right) continue;
    const joined = new Set([...left, ...right]);
    for (const member of joined) sets.set(member, joined);
  }
  return [...new Set(sets.values())].map(set => ({ wallets: set.size, members: [...set], balance: [...set].reduce((sum, address) => sum + balances.get(address)!, 0n) }));
}

/** The bundles found, the largest first. Only links the engine grades as one group count. Anyone can send to two
 * holders twice, so one-way payments, however many, stay on the map and never join wallets here. */
export function bundles(links: CoinLinks): Bundle[] {
  const balances = new Map(links.holders.filter(h => !h.service && !burnAddress(h.address)).map(h => [h.address, h.balance]));
  return components(links.links, balances).sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0));
}
