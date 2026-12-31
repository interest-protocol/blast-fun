import { isActivityTrade, type ActivityRow, type IndexedTradeLabel } from "@blast/core/modules/launchpad-contract/activity.ts";
import { describeTag, WALLET_TAG_NAMES, type TagDescription } from "#web/components/blast-ui/blocks/coin/wallet-tags.ts";

export type WalletLabel = "deployer" | IndexedTradeLabel;

/** Each label's name, from the one tag vocabulary (`wallet-tags.ts`). Insertion order is display order. */
export const WALLET_LABELS: Readonly<Record<WalletLabel, string>> = {
  deployer: WALLET_TAG_NAMES.deployer,
  whale: WALLET_TAG_NAMES.whale,
  sniper: WALLET_TAG_NAMES.sniper,
};

export function tradeWalletLabels(row: ActivityRow, deployer: string | null): readonly WalletLabel[] {
  if (!row.actor || !isActivityTrade(row)) return [];
  return row.actor === deployer ? ["deployer", ...(row.labels ?? [])] : row.labels ?? [];
}

/** A trade's labels with what earned each: the engine's figures and cutoffs when it sent them. `hidden`: the viewer hides the amounts of this trade. */
export function tradeLabelDescriptions(row: ActivityRow | undefined, labels: readonly WalletLabel[], hidden: boolean): readonly TagDescription[] {
  return labels.map((label) => describeTag(label, hidden ? undefined : row?.labelReasons));
}
