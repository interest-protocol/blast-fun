import { isActivityTrade, type ActivityRow, type IndexedTradeLabel } from "@blast/core/modules/launchpad-contract/activity.ts";
import { describeTag, type TagDescription } from "#web/components/blast-ui/blocks/coin/wallet-tags.ts";

export type WalletLabel = "deployer" | IndexedTradeLabel;

/** Each label's name and generic line, from the one tag vocabulary (`wallet-tags.ts`). Insertion order is display order. */
export const WALLET_LABELS: Readonly<Record<WalletLabel, TagDescription>> = {
  deployer: describeTag("deployer"),
  whale: describeTag("whale"),
  sniper: describeTag("sniper"),
};

export function tradeWalletLabels(row: ActivityRow, deployer: string | null): readonly WalletLabel[] {
  if (!row.actor || !isActivityTrade(row)) return [];
  return row.actor === deployer ? ["deployer", ...(row.labels ?? [])] : row.labels ?? [];
}

/** A trade's labels with what earned each: the engine's figures and cutoffs when it sent them. */
export function tradeLabelDescriptions(row: ActivityRow | undefined, labels: readonly WalletLabel[]): readonly TagDescription[] {
  return labels.map((label) => describeTag(label, row?.labelReasons));
}
