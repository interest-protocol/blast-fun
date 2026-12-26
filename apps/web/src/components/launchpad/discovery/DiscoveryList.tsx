
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import clsx from "clsx";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { shortAddress as shortId } from "@blast/core/lib/format.ts";
import { CoinPostQuantumLink } from "#web/components/blast-ui/CoinPostQuantumLink.tsx";
import { CoinVerifiedMark } from "#web/components/blast-ui/CoinVerifiedMark.tsx";
import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import Link from "next/link";
import { useId } from "react";

import type { DiscoveryRow, DiscoveryViewName } from "@blast/core/modules/launchpad-discovery/rows.ts";

import { DataState } from "../primitives/DataState";
import type { SectionState } from "../primitives/data-state";
import { MetadataIcon } from "../primitives/MetadataIcon";
import styles from "./Discovery.module.css";
import { LIFECYCLE_LABELS, orderFact, VIEW_INFO, type ViewList } from "./discovery-model";

function DiscoveryRowFact({ view, row }: Readonly<{ view: DiscoveryViewName; row: DiscoveryRow }>) {
  if (view === "new") return <>Created <DateStamp at={row.createdAtMs} plain /></>;
  if (view === "graduated" && row.graduatedAtMs !== null) {
    return <>Graduated <DateStamp at={row.graduatedAtMs} plain /></>;
  }
  return orderFact(view, row);
}

function DiscoveryTicker({ row, id, launch }: Readonly<{ row: DiscoveryRow; id: string; launch: string }>) {
  const ticker = row.symbol ?? "No ticker";
  return (
    <span className={styles.symbol} data-missing={row.symbol === null || undefined}>
      {row.verifiedTeam || row.postQuantum ? (
        <span className="coinNamed sm">
          <span className="nm" id={`${id}-ticker`}>{ticker}</span>
          {row.verifiedTeam ? <span id={`${id}-verified`}><CoinVerifiedMark size="sm" /></span> : null}
          {row.postQuantum ? <CoinPostQuantumLink coinName={row.name ?? row.symbol ?? launch} digest={row.postQuantum} size="sm" /> : null}
        </span>
      ) : ticker}
    </span>
  );
}

function DiscoveryRowLink({
  view,
  row,
  selected,
  onChoose,
}: Readonly<{ view: DiscoveryViewName; row: DiscoveryRow; selected: boolean; onChoose?: (launchId: string) => void }>) {
  const href = coinPagePath(row.coinType);
  const choose = () => onChoose?.(row.launchId);
  const id = useId();
  const launch = shortId(row.launchId);
  const label = [
    `${id}-ticker`,
    `${id}-name`,
    ...(row.verifiedTeam ? [`${id}-verified`] : []),
    `${id}-lifecycle`,
    `${id}-launch`,
    `${id}-fact`,
  ].join(" ");
  const content = <>
        <span className={styles.icon}>
          <MetadataIcon src={row.iconUrl} identity={row.coinType} symbol={row.symbol} size={32} />
        </span>
        <DiscoveryTicker row={row} id={id} launch={launch} />
        <span className={styles.name} data-missing={row.name === null || undefined} id={`${id}-name`}>
          {row.name ?? "Unnamed coin"}
        </span>
        <span className={styles.lifecycle} id={`${id}-lifecycle`}>{LIFECYCLE_LABELS[row.lifecycle]}</span>
        <span className={styles.identity} id={`${id}-launch`}>
          <code>{launch}</code>
          {row.partner ? <span> · Partner launch</span> : null}
        </span>
        <span className={styles.fact} id={`${id}-fact`}>
          <DiscoveryRowFact view={view} row={row} />
        </span>
    </>;
  const current = selected ? "page" : undefined;
  return <li>{row.postQuantum
    ? <div className={clsx(styles.row, "coinActionSurface")}>
        {content}
        <Link aria-current={current} aria-labelledby={label} className="coinPrimaryAction" data-launch-id={row.launchId} href={href} onClick={choose} />
      </div>
    : <Link className={styles.row} data-launch-id={row.launchId} aria-current={current} href={href} onClick={choose}>{content}</Link>}
  </li>;
}

/** The next useful actions when a view lists nothing. */
function EmptyActions({
  view,
  onShowView,
}: Readonly<{ view: DiscoveryViewName; onShowView: (view: DiscoveryViewName) => void }>) {
  return (
    <span className={styles.emptyActions}>
      {view === "new" ? null : (
        <ButtonBase className={styles.textButton} onClick={() => onShowView("new")}>
          Show all launches
        </ButtonBase>
      )}
      <Link href="/launch">Launch a coin</Link>
    </span>
  );
}

/**
 * One discovery view's launches in the order blast-infra served them, each a
 * link to its coin. Loading, Empty and Unavailable show no rows; Stale keeps
 * the last verified rows under an explicit label with their provenance.
 */
export function DiscoveryList({
  view,
  state,
  selectedLaunchId,
  loadingMore,
  onLoadMore,
  onShowView,
  onChoose,
}: Readonly<{
  view: DiscoveryViewName;
  state: SectionState<ViewList>;
  selectedLaunchId: string | null;
  loadingMore: boolean;
  onLoadMore: () => void;
  onShowView: (view: DiscoveryViewName) => void;
  /** Called when a launch is chosen, before the route changes. */
  onChoose?: (launchId: string) => void;
}>) {
  const info = VIEW_INFO[view];
  return (
    <DataState
      state={state}
      subject="launches"
      empty={info.empty}
      action={<EmptyActions view={view} onShowView={onShowView} />}
      recovery="Use Refresh to try again."
    >
      {(list) => (
        <>
          {list.rows.length === 0 ? (
            <EmptyState compact icon={<HelmetMark />} title={info.empty} />
          ) : (
            <ol className={styles.list} aria-label={`${info.label} launches`}>
              {list.rows.map((row) => (
                <DiscoveryRowLink
                  key={row.launchId}
                  view={view}
                  row={row}
                  selected={row.launchId === selectedLaunchId}
                  onChoose={onChoose}
                />
              ))}
            </ol>
          )}
          {list.nextCursor ? (
            <ButtonBase
              className={styles.more}
              onClick={onLoadMore}
              disabled={loadingMore}
              aria-busy={loadingMore || undefined}
            >
              {loadingMore ? <LoadingIndicator label="Loading more launches">Load more launches</LoadingIndicator> : "Load more launches"}
            </ButtonBase>
          ) : null}
        </>
      )}
    </DataState>
  );
}
