"use client";

import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { PieIcon } from "#web/components/blast-ui/Icons.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { presalePath } from "@blast/core/modules/social/items/do-the-same.ts";
import { ClaimButton } from "#web/components/social/claim/ClaimButton.tsx";
import type { MePresalePosition, MeVesting, ProfilePresale } from "@blast/core/web/contracts/profile-page.ts";

import { VestingShare } from "#web/components/vesting/parts.tsx";
import { vestingPath } from "@blast/core/modules/vesting/model.ts";

import { useHoldingSearch } from "./holding-search";
import { projectClaimPosition } from "../claim/claim-projection";
import { NO_CLAIMS } from "../claim/claim-runner";
import type { ClaimTarget } from "../claim/claims";
import type { Claims } from "../claim/use-claims";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";
import vestingStyles from "./VestingRow.module.css";
import { presaleCoin, STATUS_LABELS } from "#web/components/blast-ui/blocks/profile/presale-row-model.ts";
import { PRESALE_COLUMNS } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, NoMatches } from "#web/components/blast-ui/DataList.tsx";
import { useListSearch } from "#web/components/blast-ui/use-list-search.ts";
import { positionView, vestingView, type HoldingRight } from "../profile/profile-model";

/** Claims in place where this page can (A-03, A-04); otherwise the presale's own page says why. `said` names what is claimed. */
function PresaleClaim({ target, presaleId, claims, label, said }: Readonly<{ target: ClaimTarget; presaleId: string; claims: Claims; label: string; said: string }>) {
  if (claims.available && claims.supports(target.kind)) return <ClaimButton ariaLabel={said} claims={claims} label={label} small target={target} />;
  return <KitButtonLink aria-label={said} href={presalePath(presaleId)} intent size="xs" variant="primary">{label}</KitButtonLink>;
}

/** What a vesting pays now, or where it stands. */
function VestingRight({ right, presale, claims, label }: Readonly<{ right: HoldingRight; presale: ProfilePresale; claims: Claims; label?: string }>) {
  if (right.kind === "claim") return <PresaleClaim claims={claims} label={label ?? right.label} said={right.label} presaleId={presale.presale_id} target={right.target} />;
  return <span className={styles.posV}>
    <b>{right.top}</b>
    <span className={right.tone ? styles[right.tone] : undefined}>{right.bottom}{right.bottomAtMs === undefined ? null : <> <DateStamp at={right.bottomAtMs} label="cliff end time" /></>}</span>
  </span>;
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

/** One backed presale: what it is worth, where it stands, and Claim when it is ready. Without `claims` it is only to look at: the presale's own page claims. */
export function PositionRow({ position, hidden, nowMs, claims = NO_CLAIMS }: Readonly<{ position: MePresalePosition; hidden: boolean; nowMs: number; claims?: Claims }>) {
  const { presale } = position;
  const { claim, note, sub, tone, value } = positionView(projectClaimPosition(position, claims), hidden, nowMs);
  const said = `Claim ${presale.symbol}` + (claim?.kind === "claim_refund" ? " refund" : "");
  return <CoinRow {...presaleCoin(presale)} action={claim ? <PresaleClaim claims={claims} label="Claim" said={said} presaleId={presale.presale_id} target={claim} /> : null}
    note={note} noteTone={tone} sub={sub} tag={{ text: STATUS_LABELS[presale.status], tone: null }} value={value} />;
}

/** More presales than this get a search, and only the rows near the screen are drawn. */
const MANY = 20;

/** Presales whose coins or refund can be claimed now. */
export function ReadyPositions({ positions, ...row }: Omit<Parameters<typeof PositionRow>[0], "position"> & Readonly<{ positions: readonly MePresalePosition[] }>) {
  const { field, matches, searching, clear } = useListSearch("claims:presales", "Presales to claim");
  // A list that was long keeps its search and its place while claims make it shorter.
  const [long, setLong] = useState(false);
  if (!long && (searching || positions.length > MANY)) setLong(true);
  return <DataList action columns={PRESALE_COLUMNS.backed} inset itemKey={({ presale }) => presale.presale_id} label="Presales to claim"
    items={positions.filter(({ presale }) => matches(presale.symbol, presale.name, presale.presale_id))}
    empty={<NoMatches what="presales" onClear={clear} />}
    search={long ? field(true) : undefined} virtual={long}
    row={position => <PositionRow {...row} position={position} />} />;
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
              <CoinMark showInitial size={40} coin={{ key: view.presale.presale_id, coinType: view.presale.coin_type, symbol: view.presale.symbol, iconUrl: view.presale.icon_url || null }} />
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
              <VestingRight claims={claims} label={compact ? "Claim" : undefined} presale={view.presale} right={view.right} />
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
