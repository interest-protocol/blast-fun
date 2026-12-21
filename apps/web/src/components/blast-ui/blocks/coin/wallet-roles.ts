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
  const mutual = new Set<string>();
  for (const row of rows) {
    if (row.observed) observed.add(row.from);
    if (!sends(row) || tiers.get(row.from) !== 0 || tiers.get(row.to) !== 0) continue;
    sources.add(row.from);
    targets.add(row.to);
    if (both(row)) mutual.add(row.from);
  }
  return { sources, targets, mutual, observed };
}

/** One identity per visible address, even on the return leg of a payment. */
export function walletRoles(trail: Pick<Trail, "tiers" | "rows">, dev: string | null) {
  const { tiers } = trail;
  const { sources, targets, mutual, observed } = groupPayments(trail);
  const single = [...tiers.values()].filter(tier => tier === 0).length === 1;
  const roles = new Map<string, WalletRole>();
  for (const [address, tier] of tiers) {
    if (address === dev) roles.set(address, developer);
    else if (tier < 0) roles.set(address, { label: observed.has(address) ? "Earlier sender" : tierLabel(tier), tone: "incoming" });
    else if (tier > 0) roles.set(address, { label: tierLabel(tier), tone: "outgoing" });
    else if (single) roles.set(address, { label: "This wallet", tone: "focus" });
    else if (mutual.has(address)) roles.set(address, { label: "Both ways", tone: "both" });
    else roles.set(address, holderRole(sources.has(address), targets.has(address)));
  }
  return roles;
}

function holderRole(sent: boolean, received: boolean): WalletRole {
  if (received && !sent) return { label: "Recipient", tone: "outgoing" };
  if (sent && !received) return { label: "Sender", tone: "incoming" };
  return { label: "Holder", tone: "holder" };
}
