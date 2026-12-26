"use client";

import type { ReactNode } from "react";

import { refundsBackers, saleExact } from "@blast/core/modules/presale/presentation.ts";
import type { SocialPresaleDetail, SocialPresaleViewerEntry } from "@blast/core/web/contracts/presales.ts";
import type { SocialSaleMetadata } from "@blast/core/web/contracts/sales.ts";
import { AllocationDonut } from "#web/components/blast-ui/blocks/coin/AllocationDonut.tsx";
import { RISK_WORD, UNRATED } from "#web/components/blast-ui/blocks/coin/coin-risk-card.ts";
import { AlertCircleIcon } from "#web/components/blast-ui/Icons.tsx";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { judgedChecks, levelReason } from "#web/components/social/bonding/coin-risk.ts";
import { ChecksPanel } from "#web/components/social/bonding/CoinPageParts.tsx";
import { saleCheckStats } from "#web/components/social/bonding/sale-checks.ts";
import { LiveCoinPromotions } from "#web/components/social/promotions/LiveCoinPromotions.tsx";

import { creatorNextStep } from "./creator-next-step.tsx";
import { cx } from "./cx";
import { PresaleCover } from "./PresaleCover";
import { raisePortions, supplyPortions, supplyText, type SaleTerms } from "./sale-splits";
import { SaleFacts } from "./SaleFacts";
import { SaleLinks, type SaleDetailsState } from "./SaleDetails";
import { saleLinkRows } from "./sale-link-rows.ts";
import { shareSale } from "./share-sale.ts";
import { promotedSale, useSaleLink } from "./use-sale-link.ts";
import styles from "./SaleRows.module.css";

type Sale = SocialPresaleDetail["presale"];

/** The level first and in its colour, then the check that sets it. The launch price needs no words here: the figures above say it. */
function RiskRow({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const stats = saleCheckStats(detail);
  const { checks, level } = judgedChecks(stats, "none");
  const reason = levelReason(checks && { ...checks, rows: checks.rows.filter(({ key }) => key !== "launch") }, level);
  return <Disclosure flush title="Risk" value={<><span data-level={level ?? undefined}>{level && level !== "ok" ? <AlertCircleIcon strokeWidth={2} /> : null}{level ? RISK_WORD[level] : UNRATED}</span>{reason ? <span className={styles.why}> · {reason}</span> : null}</>}>
    <ChecksPanel stats={stats} surface="" />
  </Disclosure>;
}

function Split({ title, whole, ...ring }: Readonly<{ title: string; whole: string }> & Pick<Parameters<typeof AllocationDonut>[0], "label" | "portions">) {
  return <div>
    <h3>{title} <span>{whole}</span></h3>
    <AllocationDonut {...ring} />
  </div>;
}

/** Who gets the coins and who gets the money, as two rings. */
function SplitsRow({ sale, terms }: Readonly<{ sale: Sale; terms: SaleTerms }>) {
  const supply = supplyText(sale, terms.supply.total);
  return <Disclosure flush title="Coins and money" value={supplyText({ ...sale, symbol: "coins" }, terms.supply.total)}>
    <div className={styles.splits}>
      <Split label="Where the coins go" portions={supplyPortions(sale, terms)} title="Coins" whole={supply} />
      <Split label="Where the money goes" portions={raisePortions(sale, terms)} title="Money" whole={saleExact(sale, sale.target_usd, sale.target_atoms)} />
    </div>
  </Disclosure>;
}

/** Who bought. The people the viewer follows come after the page does, so they stand before the count and it does not move. */
function BuyersRow({ sale, entry, open, children }: Readonly<{ sale: Sale; entry: SocialPresaleViewerEntry | null; open: boolean; children: ReactNode }>) {
  const followed = entry?.following.length ?? 0;
  return <Disclosure defaultOpen={open} flush title="Backers" value={<>{followed > 0 ? <span className={styles.why}>{followed} you follow · </span> : null}{sale.participants.toLocaleString("en-US")}</>}>{children}</Disclosure>;
}

/** The creator's words, picture and links. */
function AboutRow({ sale, metadata }: Readonly<{ sale: Sale; metadata: SocialSaleMetadata | null }>) {
  const tagline = metadata?.tagline?.trim();
  const links = saleLinkRows(metadata);
  if (!tagline && links.length === 0 && !metadata?.cover) return null;
  return <Disclosure flush title="About" value={links.map(({ label }) => label).join(", ")}>
    <div className={cx("sale-about")}>
      {tagline ? <p className={cx("sale-tag")}>{tagline}</p> : null}
      {metadata?.cover ? <PresaleCover className={cx("sale-about-cover")} cover={metadata.cover} presaleId={sale.presale_id} /> : null}
      {links.length > 0 ? <span className={cx("links")}><SaleLinks metadata={metadata} /></span> : null}
    </div>
  </Disclosure>;
}

/** What happens next, for the creator alone. It comes after the page does, so it stands last and moves nothing. */
function CreatorRow({ detail, metadata, now }: Readonly<{ detail: SocialPresaleDetail; metadata: SocialSaleMetadata | null; now: number }>) {
  const toast = useToast();
  const link = useSaleLink(detail.presale, metadata);
  const step = creatorNextStep(detail, now);
  return step && <div className={styles.creator}>
    <p>{step.say}</p>
    {step.share ? <KitButton onClick={() => void shareSale(link, detail.presale.name, toast)} size="sm">Share</KitButton> : null}
  </div>;
}

/** What a presale's first screen leaves out, a quiet row each that opens on a tap. A sale that pays everyone back has no risk and splits nothing. */
export function SaleRows({ detail, details: { metadata, editable }, entry, now, buyers, buyersOpen }: Readonly<{
  detail: SocialPresaleDetail;
  details: SaleDetailsState;
  entry: SocialPresaleViewerEntry | null;
  now: number;
  /** The list of buyers, their reasons and their activity. */
  buyers: ReactNode;
  /** For a link that leads to them. */
  buyersOpen: boolean;
}>) {
  const { presale: sale, terms } = detail;
  const refunds = refundsBackers(sale, now);
  return <div className={styles.rows}>
    {refunds ? null : <RiskRow detail={detail} />}
    {refunds || !terms ? null : <SplitsRow sale={sale} terms={terms} />}
    {sale.participants > 0 ? <BuyersRow entry={entry} open={buyersOpen} sale={sale}>{buyers}</BuyersRow> : null}
    <Disclosure flush title="Details" value="">
      <div className={cx(styles.details, "sale-flat")}>
        <SaleFacts detail={detail} now={now} />
        <LiveCoinPromotions coin={promotedSale(sale)} />
      </div>
    </Disclosure>
    <AboutRow metadata={metadata} sale={sale} />
    {editable ? <CreatorRow detail={detail} metadata={metadata} now={now} /> : null}
  </div>;
}

/** The rows' names while the sale is read, each as tall as it will be. */
export function SaleRowsLoading() {
  return <div aria-hidden="true" className={styles.rows}>
    {["Risk", "Coins and money", "Details"].map((title) => <div className={styles.loading} key={title}><span>{title}</span><SkeletonText>Medium</SkeletonText></div>)}
  </div>;
}
