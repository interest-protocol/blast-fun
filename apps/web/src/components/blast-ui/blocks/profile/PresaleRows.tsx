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
import { coinBrand } from "#web/components/blast-ui/coin-brand.ts";
import { CoinArtwork } from "#web/components/blast-ui/CoinArtwork.tsx";
import { STATUS_LABELS } from "./presale-row-model.ts";
import { callRow } from "./presale-row-model.ts";
import type { Loadable } from "#web/lib/query/seed.ts";

export function CallsList({ calls, hidden, onRetry, spark }: Readonly<{ hidden: boolean; calls: Loadable<Pick<SocialProfileCalls, "calls">>; spark?: (presaleId: string, up: boolean) => ReactNode; onRetry?: () => void }>) {
  if (calls.status === "loading" || calls.status === "none") {
    return <CallsSkeleton />;
  }
  if (calls.status === "error") {
    return (
      <EmptyState action={onRetry ? <KitButton onClick={onRetry} size="sm">Try again</KitButton> : null} role="alert" title="Backed presales could not load">
        {calls.message ?? diagnosticMessage("Nothing changed. Check your connection and try again.")}
      </EmptyState>
    );
  }
  if (calls.value.calls.length === 0) return <EmptyState action={<KitButtonLink href="/presale" size="sm">Browse presales</KitButtonLink>} icon={<HelmetMark />} title="No public presale activity yet" />;
  return (
    <div className={styles.rows}>
      {calls.value.calls.map((call) => {
        const row = callRow(call);
        return (
          <Link className={styles.prow} href={presalePath(row.presale.presale_id)} key={row.presale.presale_id}>
            <PresaleMark presale={row.presale} />
            <span className={styles.t}>
              {row.presale.verified_team ? <span className={styles.named}><b>{row.presale.name}</b><CoinVerifiedMark /></span> : <b>{row.presale.name}</b>}
              {!hidden ? <span>{row.sub}</span> : null}
              {row.why ? <span className={styles.why} title={hoverExcerpt(row.why)}>{row.why}</span> : null}
            </span>
            {row.result ? spark?.(row.presale.presale_id, row.result.tone === "up") : null}
            <span className={styles.v}>
              {row.result ? (
                <>
                  <b className={styles[row.result.tone]}>{row.result.text}</b>
                  <span>since presale</span>
                </>
              ) : (
                <StatusChip status={row.status.tone} />
              )}
            </span>
          </Link>
        );
      })}
    </div>
  );
}

/** Presales created by this account; only the owner receives this list. */
export function CreatedPresalesList({ presales, onRetry }: Readonly<{ presales: Loadable<readonly ProfilePresale[]>; onRetry?: () => void }>) {
  if (presales.status === "loading" || presales.status === "none") {
    return <CallsSkeleton created />;
  }
  if (presales.status === "error") {
    return (
      <EmptyState action={onRetry ? <KitButton onClick={onRetry} size="sm">Try again</KitButton> : null} role="alert" title="Your created presales could not load">
        {presales.message ?? diagnosticMessage("Check your connection and try again.")}
      </EmptyState>
    );
  }
  if (presales.value.length === 0) {
    return <EmptyState action={<KitButtonLink href="/create" size="sm">Create a presale</KitButtonLink>} icon={<HelmetMark />} title="No created presales yet" />;
  }
  return (
    <div className={styles.rows}>
      {presales.value.map((presale) => (
        <Link className={styles.prow} href={presalePath(presale.presale_id)} key={presale.presale_id}>
          <PresaleMark presale={presale} />
          <span className={styles.t}>
            {presale.verified_team ? <span className={styles.named}><b>{presale.name}</b><CoinVerifiedMark /></span> : <b>{presale.name}</b>}
            <span>{presale.symbol} · {presale.fill_pct}% filled</span>
          </span>
          <span className={styles.v}><StatusChip status={presale.status} /></span>
        </Link>
      ))}
    </div>
  );
}

/**
 * A presale's logo (`.mk`, 34): its https (or inline raster/SVG) icon, else a
 * tile in the presale's first letter. R3-07: the mark carries its own key as
 * `mk-<key>`, so one coin's mark can be styled on its own.
 */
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

/** The sections card's rows while they load: the board's 68px rows, mark, two lines and the figure. */
function CallsSkeleton({ created = false }: Readonly<{ created?: boolean }>) {
  return (
    <div aria-busy="true" aria-label={created ? "Loading created presales" : "Loading presale calls"} className={styles.rows} role="status">
      {[0, 1, 2].map((row) => (
        <div aria-hidden="true" className={styles.prow} key={row}>
          <span className={clsx(styles.mk, styles.skeleton)} />
          <span className={styles.t}>
            <b><Text>Presale name</Text></b>
            <span><Text>{created ? "COIN · 00% filled" : "$000 at $0.0000 · now $0.0000"}</Text></span>
          </span>
          <span className={styles.v}>
            {created ? <span className="status"><Text>Trading</Text></span> : <><b><Text>0.0×</Text></b><span><Text>since presale</Text></span></>}
          </span>
        </div>
      ))}
    </div>
  );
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
