import { reciprocalPairs } from "./wallet-connections.ts";
import { sends, type Tier, type Trail } from "./wallet-layers.ts";

export type WalletRole = Readonly<{
  label: string;
  tone: "developer" | "focus" | "incoming" | "outgoing" | "both" | "holder";
}>;

export const developer: WalletRole = { label: "DEV", tone: "developer" };

export function tierLabel(tier: Tier) {
  switch (tier) {
    case -1: return "First funder";
    case 0: return "Holder";
    case 1: return "Recipient";
  }
}

function groupPayments({ tiers, rows }: Pick<Trail, "tiers" | "rows">) {
  const sources = new Set<string>();
  const targets = new Set<string>();
  const observed = new Set<string>();
  const both = reciprocalPairs(rows);
  // A two-way pair keeps the colour its line has, a recipient that paid the open wallet back included.
  const mutual = new Set(rows.filter(both).flatMap(({ from, to }) => [[from, to], [to, from]] as const)
    .filter(([address, other]) => tiers.get(other) === 0 && tiers.get(address)! >= 0).map(([address]) => address));
  for (const row of rows) {
    if (row.observed) observed.add(row.from);
    if (!sends(row) || tiers.get(row.from) !== 0 || tiers.get(row.to) !== 0) continue;
    sources.add(row.from);
    targets.add(row.to);
  }
  return { sources, targets, mutual, observed };
}

/** One identity per visible address, even on the return leg of a payment. */
export function walletRoles(trail: Pick<Trail, "tiers" | "rows"> & Partial<Pick<Trail, "shared">>, dev: string | null) {
  const { tiers, shared } = trail;
  const { sources, targets, mutual, observed } = groupPayments(trail);
  const single = [...tiers.values()].filter(tier => tier === 0).length === 1;
  const role = (address: string, tier: Tier): WalletRole => {
    if (address === dev) return developer;
    if (address === shared) return { label: "Shared wallet", tone: tier < 0 ? "incoming" : "outgoing" };
    if (tier < 0) return { label: observed.has(address) ? "Earlier sender" : tierLabel(tier), tone: "incoming" };
    if (tier === 0 && single) return { label: "This wallet", tone: "focus" };
    if (mutual.has(address)) return { label: "Both ways", tone: "both" };
    if (tier > 0) return { label: tierLabel(tier), tone: "outgoing" };
    return holderRole(sources.has(address), targets.has(address));
  };
  return new Map([...tiers].map(([address, tier]) => [address, role(address, tier)]));
}

function holderRole(sent: boolean, received: boolean): WalletRole {
  if (received && !sent) return { label: "Recipient", tone: "outgoing" };
  if (sent && !received) return { label: "Sender", tone: "incoming" };
  return { label: "Holder", tone: "holder" };
}
