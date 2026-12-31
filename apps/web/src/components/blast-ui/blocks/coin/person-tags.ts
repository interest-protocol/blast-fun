import type { WalletConcept } from "./wallet-concepts.tsx";

const OF_LABEL: Readonly<Record<string, WalletConcept>> = { dev: "deployer", whale: "whale", sniper: "sniper" };
/** The order tags stand in, the same in every tab: the first is on the face. */
const ORDER: readonly WalletConcept[] = ["deployer", "smart-money", "whale", "sniper", "vested"];

/** The tags for the labels blast-infra gives a wallet. A label with no tag of its own is left out. */
export function walletTags(labels: readonly string[]): readonly WalletConcept[] {
  return inOrder(labels.flatMap(label => OF_LABEL[label] ?? []));
}

export function inOrder(tags: Iterable<WalletConcept>): readonly WalletConcept[] {
  const has = new Set(tags);
  return ORDER.filter(tag => has.has(tag));
}
