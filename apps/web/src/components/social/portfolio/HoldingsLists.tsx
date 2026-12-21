"use client";

import { ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { PieIcon } from "#web/components/blast-ui/Icons.tsx";
import { actionClasses } from "#web/components/blast-ui/control-classes.ts";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { useLayoutEffect, useRef, type ReactNode } from "react";

import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { ClaimButton } from "#web/components/social/claim/ClaimButton.tsx";
import type { MePresalePosition, MeVesting, ProfilePresale } from "@blast/core/web/contracts/profile-page.ts";

import { VestingShare } from "#web/components/vesting/parts.tsx";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";

import { useHoldingSearch } from "./holding-search";
import { projectClaimPosition } from "../claim/claim-projection";
import { NO_CLAIMS } from "../claim/claim-runner";
import type { Claims } from "../claim/use-claims";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import vestingStyles from "./VestingRow.module.css";
import { EmptyPresales, PresaleHeader, PresaleMark, PresaleRow } from "#web/components/blast-ui/blocks/profile/PresaleRows.tsx";
import { CompactStepper } from "../profile/parts";
import { positionView, vestingView, type HoldingRight } from "../profile/profile-model";

/**
 * The positions and vesting schedules of one's holdings (the gate's
 * `positionsHTML` and `vestingsHTML`, which oa41 leaves as they were): the
 * Portfolio page's Presales and Vestings tabs (R3-74), and the own profile's
 * holdings card until R3-76 takes it off the profile. A refund, tokens or
 * a vested share is claimed in place from its row (A-03, A-04: the gate's
 * `claim` and `vclaim`), through the host's `claims`; the host toasts the
 * answer and its reads repaint the row.
 */

function Right({ right, presaleId, claims, label }: Readonly<{ right: HoldingRight; presaleId: string; claims: Claims; label?: string }>) {
  if (right.kind === "claim") {
    if (claims.available && claims.supports(right.target.kind)) return <ClaimButton claims={claims} label={label ?? right.label} small target={right.target} />;
    // No claim path here (claiming is off, or nobody is signed in): the sale page says why.
    return (
      <Link className={actionClasses.smallPrimary} href={presalePath(presaleId)}>
        {label ?? right.label}
      </Link>
    );
  }
  return (
    <span className={styles.posV}>
      <b>{right.top}</b>
      <span className={right.tone ? styles[right.tone] : undefined}>{right.bottom}{right.bottomAtMs === undefined ? null : <> <DateStamp at={right.bottomAtMs} label="cliff end time" /></>}</span>
    </span>
  );
}

function HoldingTop({ presale, title, sub }: Readonly<{ presale: ProfilePresale; title: string; sub: ReactNode }>) {
  return (
    <Link className={styles.posTop} href={presalePath(presale.presale_id)}>
      <PresaleMark presale={presale} />
      <span className={styles.t}>
        {presale.verified_team ? <span className={styles.named}><b>{title}</b><CoinVerifiedMark /></span> : <b>{title}</b>}
        <span>{sub}</span>
      </span>
    </Link>
  );
}

/** A schedule's line with its cliff kept on one line ("3-mo cliff" never breaks at its hyphen), as the gate's `.nw`. */
function vestingSub(sub: string): ReactNode {
  const at = sub.search(/\d+-mo cliff$/);
  if (at < 0) return sub;
  return (
    <>
      {sub.slice(0, at)}
      <span className={styles.nw}>{sub.slice(at, -" cliff".length)}</span>
      {" cliff"}
    </>
  );
}

/**
 * A schedule's unlocked share. The width is set through the DOM: the page's
 * CSP allows no inline style attribute, which a server-rendered `style`
 * would be (the pattern of the gold card's composition bar).
 */
function UnlockBar({ pct, className }: Readonly<{ pct: number; className?: string }>) {
  const fill = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (fill.current) fill.current.style.width = `${pct}%`;
  }, [pct]);
  return (
    <span className={join(styles.bar, className)}>
      <i ref={fill} />
    </span>
  );
}

type ListClasses = Readonly<{ list?: string; row?: string }>;

const join = (...names: readonly (string | undefined)[]) => names.filter(Boolean).join(" ");

/** The presale positions, each with its compact stepper (R3-85 restyles the stepper). */
export function PositionsList({
  positions,
  hidden,
  nowMs,
  classes = {},
  claims = NO_CLAIMS,
  compact = false,
  profile = false,
}: Readonly<{ profile?: boolean; positions: readonly MePresalePosition[]; hidden: boolean; compact?: boolean; nowMs: number; classes?: ListClasses; claims?: Claims }>) {
  const list = useHoldingSearch(positions, position => `${position.presale.name} ${position.presale.symbol} ${position.presale.presale_id}`, compact ? "claimable-presales" : "presales");
  if (profile) {
    if (!positions.length) return <EmptyPresales title="No backed presales yet" />;
    return <>
      {list.search}
      {list.rows.length > 0 && <PresaleHeader detail="Value · Status" />}
      {list.rows.map(position => {
        const view = positionView(projectClaimPosition(position, claims), hidden, nowMs);
        const { presale, right } = view;
        return <PresaleRow key={presale.presale_id} presale={presale} sub={view.sub}
          action={right.kind === "claim" && <Right claims={claims} presaleId={presale.presale_id} right={right} />}
          value={right.kind === "figures" && <>
            <b>{right.top}</b>
            <span className={right.tone ? styles[right.tone] : undefined}>{position.status === "delivered" && presale.status === "cancelled" ? "Cancelled" : right.bottom}</span>
          </>} />;
      })}
      {list.pager}
    </>;
  }
  if (positions.length === 0) return <EmptyState icon={<PieIcon />} title="Presales you back appear here" action={<ButtonLink href="/presale">Browse presales</ButtonLink>} />;
  return (
    <div className={join(styles.pfList, classes.list)}>
      {list.search}
      {list.rows.map((position) => {
        const view = positionView(projectClaimPosition(position, claims), hidden, nowMs);
        return (
          <div className={join(styles.posRow, classes.row)} data-compact={compact || undefined} data-list-row={view.presale.presale_id} key={view.presale.presale_id}>
            <HoldingTop presale={view.presale} sub={view.sub} title={view.presale.name} />
            <Right claims={claims} presaleId={view.presale.presale_id} right={view.right} />
            {compact ? null : <CompactStepper nowMs={nowMs} presale={view.presale} />}
          </div>
        );
      })}
      {list.pager}
    </div>
  );
}

/** The vesting schedules paying the viewer's wallets: the unlocked share and Claim or the schedule's state. */
export function VestingsList({
  vestings,
  hidden,
  nowMs,
  classes = {},
  claims = NO_CLAIMS,
  compact = false,
}: Readonly<{ vestings: readonly MeVesting[]; hidden: boolean; compact?: boolean; nowMs: number; classes?: ListClasses; claims?: Claims }>) {
  const list = useHoldingSearch(vestings, vesting => `${vesting.presale.name} ${vesting.presale.symbol} ${vesting.symbol ?? ""} ${vesting.schedule_id}`, compact ? "claimable-vestings" : "presale-vestings");
  if (vestings.length === 0) return <EmptyState icon={<PieIcon />} title="Nothing vesting" />;
  return (
    <div className={join(styles.pfList, classes.list)}>
      {list.search}
      {list.rows.map((vesting) => {
        const view = vestingView(vesting, hidden, nowMs, claims);
        return (
          <div className={join(styles.posRow, classes.row, compact ? undefined : vestingStyles.row)} data-compact={compact || undefined} data-list-row={vesting.schedule_id} key={vesting.schedule_id}>
            <Link className={join(styles.posTop, compact ? undefined : vestingStyles.identity)} href={vestingPath(vesting.schedule_id)}>
              <PresaleMark presale={view.presale} />
              <span className={styles.t}>
                <b>{view.title}</b>
                <span className="num">{compact ? `${view.balances.available} ${view.symbol}` : vestingSub(view.sub)}</span>
              </span>
            </Link>
            {compact ? null : <dl className={vestingStyles.balances} aria-label={`${view.symbol} vesting balances`}>
              <div><dt>Claimed</dt><dd>{view.balances.claimed} <span>{view.symbol}</span></dd></div>
              <div><dt>Unclaimed</dt><dd>{view.balances.remaining} <span>{view.symbol}</span></dd></div>
              <div><dt>Available to claim</dt><dd>{view.balances.available} <span>{view.symbol}</span></dd></div>
            </dl>}
            <div className={compact ? undefined : vestingStyles.action}>
              {compact ? null : <VestingShare id={vesting.schedule_id} />}
              <Right claims={claims} label={compact ? "Claim" : undefined} presaleId={view.presale.presale_id} right={view.right} />
            </div>
            {compact ? null : <>
              <div className={join(styles.vzRow, vestingStyles.progress)}>
                <UnlockBar className={vestingStyles.bar} pct={view.bar} />
                <span><b>{view.progress}</b>{view.remaining ? <> · {view.remaining}</> : null}</span>
              </div>
            </>}
          </div>
        );
      })}
      {list.pager}
    </div>
  );
}
