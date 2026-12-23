import type { ReactNode } from "react";

import { ppmPct } from "@blast/core/web/format.ts";
import { venueName } from "@blast/core/lib/format.ts";
import { launchCreatorFeeRecipient, launchFigures, launchSplit, launchVenueTiers, pct, poolQuoteBps, sumBps, type LaunchDraft, type LaunchRecipient, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { normalizeSaleLink } from "@blast/core/modules/social/sales/validate.ts";

import type { FormFact } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { LaunchUnit as Unit } from "#web/components/blast-ui/blocks/launch/LaunchUnit.tsx";
import { compact, creatorRecipientLabel, launchAmount, quoteLabel } from "./launch-format";
import styles from "./launch-card.module.css";
import type { LaunchState } from "./launch-store";

/** A wallet that gets a share, named after it, so a long name never hides the share: "1. 3% · Marketing". */
export type ReviewWallet = Readonly<{ label: string; address: string }>;

/** One group of the review: what it comes to on its own line, and every value behind it. */
export type LaunchReviewGroup = Readonly<{ title: string; value: ReactNode; rows: readonly FormFact[]; wallets: readonly ReviewWallet[] }>;

const share = (label: string, bps: number): readonly FormFact[] => (bps > 0 ? [{ label, value: pct(bps) }] : []);

const named = (rows: readonly LaunchRecipient[], unnamed: string): readonly ReviewWallet[] =>
  rows.map(({ address, bps, label }, index) => ({ label: `${index + 1}. ${pct(bps)} · ${label.trim() || unnamed}`, address }));

/** The letters a link has beside its name on a small phone. A longer one is read whole under it, as an address is. */
const LINK_ROOM = 24;

/** What whoever takes the creator's fees gets with them, when that is not the wallet that launches. */
export const EDITING_RIGHTS: FormFact = { label: "Also gets", value: "Coin editing rights" };

/** The coin's links as they are published. */
function linkRows(draft: LaunchDraft): readonly FormFact[] {
  const site = normalizeSaleLink(draft.site);
  const links = [
    ["Website", site.ok ? site.value : ""], ["X", draft.x_handle && `@${draft.x_handle}`], ["Telegram", draft.telegram && `t.me/${draft.telegram}`],
    ["Docs", draft.docs_url], ["Audit", draft.audit_url],
  ] as const;
  return links.flatMap(([label, value]) => (value ? [{ label, value: <span className={styles.link}>{value}</span>, ...(value.length > LINK_ROOM && { wide: true as const }) }] : []));
}

/** What the coin's page will say: the description itself is shown whole above these. */
export function aboutGroup({ draft }: Pick<LaunchState, "draft">): LaunchReviewGroup {
  const rows = linkRows(draft);
  const added = rows.length + [draft.description, draft.tagline].filter((words) => words.trim()).length;
  return { title: "Description & links", value: added > 0 ? `${added} added` : "None", rows, wallets: [] };
}

/** Where the creator's fees go, in the words the form uses. */
export function creatorDestination(draft: LaunchDraft): string {
  return creatorRecipientLabel(draft) ?? (launchCreatorFeeRecipient(draft).kind === "account" ? "Your Blast account" : "This wallet");
}

function supplyGroup(draft: LaunchDraft, rules: LaunchRules): LaunchReviewGroup {
  const split = launchSplit(draft, rules);
  return {
    title: "Supply", value: `Curve ${pct(split.curve_bps)} · pool ${pct(split.pool_bps)}`, wallets: named(draft.recipients, "Team wallet"),
    rows: [
      { label: "Total supply", value: "1,000,000,000" },
      ...share("Curve", split.curve_bps), ...share("Pool", split.pool_bps), ...share("Blast", split.protocol_bps),
      ...share("Team wallets", split.allocated_bps), ...share("Locked forever", split.unallocated_bps),
      { label: "Unsold tokens", value: `${pct(split.unsold_bps)} ${draft.burnable ? "burned" : "locked forever"}` },
      { label: "Sell burn", value: draft.sell_burn_bps ? pct(draft.sell_burn_bps) : "Off" },
      { label: "Decimals", value: draft.decimals },
    ],
  };
}

function curveGroup(draft: LaunchDraft, rules: LaunchRules): LaunchReviewGroup {
  const unit = <Unit symbol={quoteLabel(draft.quote_type)} />;
  const amount = (value: string) => <>{value} {unit}</>;
  return {
    title: "Curve", wallets: [], value: <>Raise {amount(compact(draft.graduation_target))}</>,
    rows: [
      { label: "Starting liquidity", value: amount(launchAmount(draft.virtual_quote)) },
      { label: "Raise target", value: amount(launchAmount(draft.graduation_target)) },
      { label: "Raise to pool", value: pct(poolQuoteBps(rules)) },
      { label: "Raise to Blast", value: pct(rules.protocol_quote_bps) },
    ],
  };
}

function poolGroup(draft: LaunchDraft, rules: LaunchRules): LaunchReviewGroup {
  const figures = launchFigures(draft, rules);
  const symbol = quoteLabel(draft.quote_type);
  const venue = venueName(draft.venue);
  const spacing = launchVenueTiers(rules, draft.venue, draft.quote_type).find(([, fee]) => fee === draft.pool_fee)?.[0];
  return {
    title: "Pool", wallets: [], value: `${venue} · ${ppmPct(draft.pool_fee)}`,
    rows: [
      { label: "Venue", value: venue },
      { label: "Pool fee", value: ppmPct(draft.pool_fee) },
      { label: "Tick spacing", value: spacing ?? null },
      { label: `Pool ${symbol}`, value: figures && compact(figures.poolQuote) },
      { label: "Pool tokens", value: figures && compact(figures.poolTokens) },
      { label: "Liquidity", value: "Locked forever" },
    ],
  };
}

function feesGroup(draft: LaunchDraft, rules: LaunchRules): LaunchReviewGroup {
  const symbol = quoteLabel(draft.quote_type);
  const token = draft.symbol || "tokens";
  const creator = launchCreatorFeeRecipient(draft);
  return {
    title: "Fees", value: `${creatorDestination(draft)} · ${pct(draft.creator_fee_bps)}`,
    wallets: [...(creator.kind === "address" ? [{ label: "Creator fees to", address: creator.address }] : []), ...named(draft.fee_recipients, "Fee wallet")],
    rows: [
      ...(creator.kind === "address" ? [] : [{ label: "Creator fees to", value: creatorDestination(draft) }]),
      ...(creator.kind === "publishing_wallet" ? [] : [EDITING_RIGHTS]),
      { label: "Curve fee", value: `${pct(rules.quote_fee_bps)} ${symbol} + ${pct(rules.meme_fee_bps)} ${token}` },
      { label: "Creator, curve", value: pct(10_000 - rules.protocol_fee_share_bps) },
      { label: "Blast, curve", value: pct(rules.protocol_fee_share_bps) },
      { label: "Blast, pool", value: `${pct(rules.pool_fee_quote_bps)} ${symbol} + ${pct(rules.pool_fee_meme_bps)} ${token}` },
      { label: "Creator, pool", value: pct(draft.creator_fee_bps) },
      ...share("Holders", draft.holders_fee_bps), ...share("Auto LP", draft.auto_lp_fee_bps), ...share("Buyback & burn", draft.burn_fee_bps),
      ...share("Fee wallets", sumBps(draft.fee_recipients)),
    ],
  };
}

/** Every setting the launch sends, in the order of the form. */
export function launchReviewGroups(state: Pick<LaunchState, "draft">, rules: LaunchRules): readonly LaunchReviewGroup[] {
  const { draft } = state;
  return [aboutGroup(state), feesGroup(draft, rules), curveGroup(draft, rules), supplyGroup(draft, rules), poolGroup(draft, rules)];
}
