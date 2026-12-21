import type { CoinLinks, HolderCluster, HolderLink, LinkProof, MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";

export function burnAddress(address: string) {
  return /^0x(?:0+|0*dead)$/i.test(address);
}

function pair(a: string, b: string) {
  return a < b ? a + "/" + b : b + "/" + a;
}

type Receipt = Pick<HolderLink, "from" | "to" | "first" | "count" | "kind">;
type Strength = "Weak" | "Stronger" | "Mixed" | "Limited history";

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
  return group.proofs.filter(leg => group.members.includes(leg.from) && group.members.includes(leg.to))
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

export function connectionStrength(group: HolderCluster | MediumGroup, evidence: readonly HolderLink[] = []): Strength {
  const rows = "grade" in group ? evidence : directLegs(group);
  if (!rows.length) return "grade" in group ? "Limited history" : "Weak";
  const strong = strongerPairs(rows);
  if (!strong.size) return "Weak";
  return rows.every(row => strong.has(pair(row.from, row.to))) ? "Stronger" : "Mixed";
}

// Keep the map's full connected balances. For Bundle, walk only repeated
// or coordinated pairs. One weak bridge must never join two such sets.
function components(rows: readonly Receipt[], balances: Map<string, bigint>) {
  const sets = new Map<string, Set<string>>();
  for (const { from, to } of strongerPairs(rows).values()) {
    if (!balances.has(from) || !balances.has(to)) continue;
    const left = sets.get(from) ?? new Set([from]);
    const right = sets.get(to) ?? new Set([to]);
    if (left === right) continue;
    const joined = new Set([...left, ...right]);
    for (const member of joined) sets.set(member, joined);
  }
  return [...new Set(sets.values())].map(set => [...set].reduce((sum, address) => sum + balances.get(address)!, 0n));
}

export function bundleShares(links: CoinLinks): bigint[] {
  const balances = new Map(links.holders.filter(h => !h.service && !burnAddress(h.address)).map(h => [h.address, h.balance]));
  const rows = [...links.links, ...links.mediumGroups.flatMap(directLegs)];
  const shares = components(rows, balances).map(value => links.liveSupply ? value * 10_000n / links.liveSupply : 0n);
  // Preserve the published risk band when receipts were withheld.
  if (links.linksOmitted || !links.links.length) shares.push(...links.clusters.map(group => group.shareBps));
  return shares.sort((a, b) => Number(b - a));
}
