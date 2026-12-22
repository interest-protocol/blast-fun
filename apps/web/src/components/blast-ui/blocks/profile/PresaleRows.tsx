"use client";

import type { ReactNode } from "react";

import { hoverExcerpt } from "#web/lib/hover-text.ts";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import type { ProfilePresale, ProfilePresaleStatus, SocialProfileCalls } from "@blast/core/web/contracts/profile-page.ts";
import clsx from "clsx";
import { SkeletonBox, SkeletonRegion, SkeletonText as Text } from "../../Skeleton.tsx";
import styles from "./Profile.module.css";
import list from "./HistoryRow.module.css";
import { coinBrand } from "#web/components/blast-ui/coin-brand.ts";
import { CoinArtwork } from "#web/components/blast-ui/CoinArtwork.tsx";
import { STATUS_LABELS, callRow } from "./presale-row-model.ts";
import type { Loadable } from "#web/lib/query/seed.ts";

type Sale = Pick<ProfilePresale, "presale_id" | "symbol" | "name" | "icon_url" | "coin_type" | "verified_team">;

export function PresaleHeader({ title = "Coin", detail }: Readonly<{ title?: string; detail: string }>) {
  return <div className={clsx(list.group, list.presale)}>
    <h2>{title}</h2><span>{detail}</span>
  </div>;
}

/** The row links to the sale. Claim and notification controls stay outside the link. */
export function PresaleRow({ presale, lane, sub, why, spark, value, action }: Readonly<{
  presale: Sale; lane?: string; sub?: ReactNode; why?: string | null; spark?: ReactNode; value?: ReactNode; action?: ReactNode;
}>) {
  return <div className={clsx(list.row, list.presale)} data-list-row={presale.presale_id} data-list-lane={lane}>
    <Link className={list.identity} href={presalePath(presale.presale_id)}>
      <PresaleMark presale={presale} />
      <span className={list.name}>
        <b title={presale.name}><span>{presale.name}</span>{presale.verified_team && <CoinVerifiedMark />}</b>
        {sub && <span className={list.description} title={typeof sub === "string" ? sub : undefined}>{sub}</span>}
        {why && <span className={styles.why} title={hoverExcerpt(why)}>{why}</span>}
      </span>
      {spark}
      {value && <span className={styles.outcome}>{value}</span>}
    </Link>
    {action}
  </div>;
}

/** Presales are rows on Home, so that is where an empty list sends the reader; an empty Created list has nowhere to send them. */
export function EmptyPresales({ title, browse = true }: Readonly<{ title: string; browse?: boolean }>) {
  return <EmptyState icon={<HelmetMark />} title={title}
    action={browse ? <KitButtonLink href="/" size="sm">Browse launches</KitButtonLink> : undefined} />;
}

export function CallsList({ calls, hidden, onRetry, spark }: Readonly<{ hidden: boolean; calls: Loadable<Pick<SocialProfileCalls, "calls">>; spark?: (presaleId: string, up: boolean) => ReactNode; onRetry?: () => void }>) {
  if (calls.status === "loading" || calls.status === "none") {
    return <PresaleListSkeleton label="Loading presale calls" />;
  }
  if (calls.status === "error") {
    return (
      <EmptyState action={onRetry ? <KitButton onClick={onRetry} size="sm">Try again</KitButton> : null} role="alert" title="Backed presales could not load">
        {calls.message ?? diagnosticMessage("Nothing changed. Check your connection and try again.")}
      </EmptyState>
    );
  }
  if (!calls.value.calls.length) return <EmptyPresales title="No public presale activity yet" />;
  return <>
    <PresaleHeader title="Public activity" detail="Result" />
    {calls.value.calls.map(call => {
      const row = callRow(call);
      return <PresaleRow lane="public-activity" key={row.presale.presale_id} presale={row.presale} sub={hidden ? null : row.sub} why={row.why}
        spark={row.result && spark?.(row.presale.presale_id, row.result.tone === "up")}
        value={row.result ? <><b className={styles[row.result.tone]}>{row.result.text}</b><span>since presale</span></>
          : <StatusChip status={row.status.tone} />} />;
    })}
  </>;
}

/** Presales created by this account; only the owner receives this list. */
export function CreatedPresalesList({ presales, onRetry }: Readonly<{ presales: Loadable<readonly ProfilePresale[]>; onRetry?: () => void }>) {
  if (presales.status === "loading" || presales.status === "none") {
    return <PresaleListSkeleton label="Loading created presales" />;
  }
  if (presales.status === "error") {
    return (
      <EmptyState action={onRetry ? <KitButton onClick={onRetry} size="sm">Try again</KitButton> : null} role="alert" title="Your created presales could not load">
        {presales.message ?? diagnosticMessage("Check your connection and try again.")}
      </EmptyState>
    );
  }
  if (!presales.value.length) return <EmptyPresales title="No created presales yet" browse={false} />;
  return <>
    <PresaleHeader detail="Status" />
    {presales.value.map(presale => <PresaleRow key={presale.presale_id} presale={presale}
      sub={presale.symbol + " · " + presale.fill_pct + "% filled"} value={<StatusChip status={presale.status} />} />)}
  </>;
}

export function PresaleMark({ presale }: Readonly<{ presale: Pick<ProfilePresale, "icon_url" | "symbol"> & Readonly<{ presale_id?: string; coin_type?: string }> }>) {
  const brand = coinBrand(presale.coin_type);
  return <span aria-hidden="true" className={styles.mk} data-brand-shape={brand?.shape}><CoinArtwork src={presale.icon_url} coinType={presale.coin_type} fallbackId={presale.presale_id ?? "unknown"} size={34} /></span>;
}

/**
 * A status chip. `status` is the app-wide class, defined once in
 * `blast-ui.css` (R3-04: Open is pink, Trading neutral), so it is not
 * re-declared here — a module class would be hashed and miss that definition.
 */
export function StatusChip({ status }: Readonly<{ status: ProfilePresaleStatus }>) {
  return (
    <span className="status" data-tone={status}>
      {STATUS_LABELS[status]}
    </span>
  );
}

export function PresaleListSkeleton({ label }: Readonly<{ label: string }>) {
  return <SkeletonRegion label={label} listPending>
    <div className={clsx(list.group, list.presale)} aria-hidden="true"><Text>Coin</Text><Text>Status</Text></div>
    {[0, 1, 2].map(row => <div className={list.row} aria-hidden="true" key={row}>
      <SkeletonBox className={list.tileSkeleton} />
      <span className={list.name}><b><Text>Presale name</Text></b><span><Text>COIN · 00% filled</Text></span></span>
      <Text>Trading</Text>
    </div>)}
  </SkeletonRegion>;
}

/**
 * Claimable presale rows before the holdings read: the real row's grid, mark, two lines and a
 * small Claim-sized block (2rem, 44px on touch, as the real small Claim), so
 * the first row lands where its skeleton was.
 */
export function ClaimRowsSkeleton({ label = "Loading your holdings", count = 2, compact = true, classes = {} }: Readonly<{ label?: string; count?: number; compact?: boolean; classes?: Readonly<{ list?: string; row?: string }> }>) {
  return (
    <SkeletonRegion className={clsx(styles.pfList, classes.list)} label={label}>
      {Array.from({ length: count }, (_, row) => (
        <div aria-hidden="true" className={clsx(styles.posRow, classes.row)} data-compact={compact || undefined} key={row}>
          <span className={styles.posTop}>
            <SkeletonBox className={styles.markSkeleton} />
            <span className={styles.t}>
              <b><Text>Presale name</Text></b>
              <span><Text>12,500 COIN unlocked</Text></span>
            </span>
          </span>
          <SkeletonBox className={styles.claimSkeleton} />
          {/* A wide row carries the sale's stepper under it: the stepper's own box, its labels hidden. */}
          {compact ? null : (
            <ol className={styles.stepper}>
              {["Live", "Closed", "Claim"].map((step) => <li key={step}><span className={styles.stL}>{step}</span></li>)}
            </ol>
          )}
        </div>
      ))}
    </SkeletonRegion>
  );
}
