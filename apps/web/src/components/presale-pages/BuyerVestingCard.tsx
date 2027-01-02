"use client";

import clsx from "clsx";
import { useQuery } from "@tanstack/react-query";

import { CheckIcon, ClockIcon, CoinsIcon, CollectIcon, LockIcon, PeopleIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { TokenAmount } from "#web/components/vesting/DetailValues.tsx";
import { unlockRows } from "#web/components/social/commit/presale-rows.tsx";
import { presaleDetailQuery } from "#web/components/social/presale-queries.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";

import fade from "#web/components/blast-ui/FadeCard.module.css";
import { Row } from "./bits";
import { cx } from "./cx";

const ZERO_ATOMS = 0n;

type BuyerTerms = NonNullable<SocialPresaleDetail["terms"]>["buyer_vesting"];

/**
 * The Sale board's Buyer vesting card: configured timing and actual escrow balances have separate meanings. A cancelled
 * sale has no claim to start a schedule, so only balances that already exist remain.
 */
export function BuyerVestingCard({ detail }: Readonly<{ detail: SocialPresaleDetail }>) {
  const client = useAppQueryClient();
  const query = useQuery({ ...presaleDetailQuery(detail.presale.presale_id), enabled: false }, client);
  const cancelled = detail.presale.phase === "cancelled";
  const terms = cancelled ? null : detail.terms?.buyer_vesting;
  const totals = detail.buyer_vesting;
  const pending = query.isFetching && (terms === undefined || totals === undefined);
  return (
    <section aria-labelledby={`bvest-${detail.presale.presale_id.slice(-6)}`} className={clsx(cx("card sale-card"), fade.surface)}>
      <div className={cx("sec-title")}><h2 id={`bvest-${detail.presale.presale_id.slice(-6)}`}>Buyer vesting</h2></div>
      {pending ? <p aria-busy="true" aria-label="Loading buyer vesting" role="status"><SkeletonText>Buyer schedule and balances</SkeletonText></p> : null}
      {cancelled ? null : <BuyerTiming terms={terms} pending={pending} />}
      <BuyerBalances detail={detail} pending={pending} />
      {query.isError ? <p className={cx("plain")} role="alert">Couldn’t refresh buyer vesting.{totals ? " Showing the last known balances." : " Try again in a moment."}</p> : null}
      {(query.isError || !pending && (terms === undefined || terms !== null && !totals)) ? <KitButton className={cx("row-retry")} onClick={() => void query.refetch()} size="xs">Try again</KitButton> : null}
    </section>
  );
}

function BuyerTiming({ terms, pending }: Readonly<{ terms: BuyerTerms; pending: boolean }>) {
  if (terms === undefined) return pending ? null : <p className={cx("plain")} role="status">The buyer schedule is unavailable.</p>;
  return <dl className={cx("kv")}>{unlockRows(terms).map(({ label, value }) => <Row icon={<ClockIcon />} key={label} label={label}>{value}</Row>)}</dl>;
}

function BuyerBalances({ detail, pending }: Readonly<{ detail: SocialPresaleDetail; pending: boolean }>) {
  const terms = detail.terms?.buyer_vesting;
  const totals = detail.buyer_vesting;
  if (!totals) return terms && !pending ? <p className={cx("plain")} role="status">Buyer balances are unavailable.</p> : null;
  if (!terms && totals.schedules === 0) return null;
  const outstanding = terms && detail.terms && detail.presale.phase === "trading"
    ? BigInt(detail.terms.supply.participants.amount) - BigInt(totals.total)
    : ZERO_ATOMS;
  const amount = (value: string, label: string) => <TokenAmount decimals={detail.presale.sale_decimals} label={label} symbol={detail.presale.symbol} value={value} />;
  return <dl className={cx("kv")}>
    <Row icon={<PeopleIcon />} label="Schedules">{totals.schedules.toLocaleString("en-US")}</Row>
    <Row icon={<LockIcon />} label="In vesting">{amount(totals.total, "Total tokens in buyer schedules")}</Row>
    <Row icon={<CheckIcon />} label="Released">{amount(totals.claimed, "Total tokens released to buyers")}</Row>
    <Row icon={<CoinsIcon />} label="Still to come">{amount(totals.remaining, "Total tokens remaining in buyer vesting")}</Row>
    {outstanding > ZERO_ATOMS ? <Row icon={<CollectIcon />} label="Not claimed yet">{amount(outstanding.toString(), "Buyer tokens awaiting initial claim")}</Row> : null}
  </dl>;
}
