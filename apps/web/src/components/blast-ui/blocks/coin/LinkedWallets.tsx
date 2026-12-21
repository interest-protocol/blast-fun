"use client";

import { Activity, useState, type ReactNode, type Ref, type RefObject } from "react";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ChevronIcon } from "#web/components/blast-ui/Icons.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitDialogHeader, KitDialogPopup } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { SkeletonBox, SkeletonRegion, SkeletonRows, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { DistributionMap } from "./DistributionMap.tsx";
import sourceStyles from "./DistributionMap.module.css";
import { share } from "./distribution-model.ts";
import { LinkedHolders } from "./LinkedHolders.tsx";
import { bundleAnswered, linkedDetail, linkedFigure, linkedState, type LinkedUnits, type LinksRead } from "./linked-holders.ts";
import styles from "./LinkedHolders.module.css";

const ZERO = 0n;

/**
 * Where a coin page shows its possibly linked wallets: a Checks row that opens the map, the map
 * behind any trigger (a dialog on desktop, a sheet on phones), and the Holders tab's List/Map
 * switch. Each takes the screen's links read (`LinksRead`); none fetches.
 */

function LinksBody({ read, units }: Readonly<{ read: LinksRead; units: LinkedUnits }>) {
  const sources = read.distributions;
  if (!sources || (read.links?.balanceHistory === "snapshot" && !sources.snapshot && !sources.failed)) return <Ownership read={read} units={units} />;
  return <MapViews key={sources.coin} sources={sources} read={read} units={units} />;
}

type MapProps = Readonly<{
  read: LinksRead; units: LinkedUnits; sources: NonNullable<LinksRead["distributions"]>;
}>;

function DistributionBody({ read, units, sources }: MapProps) {
  const { snapshot, pending, failed, retry } = sources;
  if (snapshot) return <>
    {failed && <div role="alert">Refresh failed. Showing the last snapshot. <KitButton onClick={retry}>Retry</KitButton></div>}
    <DistributionMap namesActive={sources.active} snapshot={snapshot} units={units} dev={read.dev ?? null} />
  </>;
  if (failed) return <EmptyState role="alert" title="Distribution history couldn’t load" action={<KitButton onClick={retry}>Retry</KitButton>} />;
  if (pending) return <SkeletonRegion label="Loading distributions"><SkeletonText>Distribution history</SkeletonText></SkeletonRegion>;
  return <EmptyState title="Distribution history is unavailable for this coin" />;
}

function hasDistributionEvidence({ snapshot, failed }: MapProps["sources"]) {
  return failed || (snapshot && snapshot.coverage.status !== "unavailable" && snapshot.positions.some(wallet => !wallet.service));
}

function MapViews({ read, units, sources }: MapProps) {
  const [choice, change] = useState<"links" | "sources" | null>(null);
  const view = choice ?? (read.uncovered ? "sources" : "links");
  const { snapshot, failed } = sources;
  // Never replace a live map with an empty sample. Preserve the current selection on refresh.
  const offer = view === "sources" || hasDistributionEvidence(sources);
  const held = snapshot?.positions.reduce((total, wallet) => wallet.service ? total : total + wallet.balance, ZERO) ?? ZERO;
  return <div className={sourceStyles.frame}>
    {offer && <div className={sourceStyles.switch}>
      <Seg aria-label="Wallet evidence" value={view} onValueChange={change} size="sm"
        items={[{ value: "links", label: "Links" }, { value: "sources", label: "Distributions" }]} />
      {view === "links" && snapshot && snapshot.positions.length > 0 && !failed &&
        <span className={sourceStyles.summary}>Recipients hold {share(held, snapshot.originalSupply)} of launch supply · {snapshot.coverage.status === "partial" ? "Partial history" : "Sample"}</span>}
    </div>}
    <Activity mode={view === "links" ? "visible" : "hidden"}><Ownership read={read} units={units} /></Activity>
    {view === "sources" && <DistributionBody read={read} units={units} sources={sources} />}
  </div>;
}

function Ownership({ read, units }: Readonly<{ read: LinksRead; units: LinkedUnits }>) {
  if (read.links) return <LinkedHolders links={read.links} units={{ ...units, mainnet: read.mainnet }} updatedAt={read.updatedAt} names={read.names} dev={read.dev} />;
  if (read.uncovered) return <EmptyState title="Connected wallets aren’t available for this coin yet" />;
  if (read.failed) {
    return <EmptyState role="alert" title="Connected wallets couldn’t load" action={<KitButton size="lg" onClick={read.retry}>Retry</KitButton>} />;
  }
  // The answer's own frame, headline, map well and rows, so nothing moves when the read lands.
  return <SkeletonRegion label="Loading linked wallets" className={styles.frame}><div className={styles.view} aria-hidden="true">
    <div className={styles.head}>
      <p className={styles.headline}><SkeletonText>No links found among the top 200 holders</SkeletonText></p>
      <p className={styles.subline}><SkeletonText>200 top holders hold 00.00%, the largest 0.00%</SkeletonText></p>
    </div>
    <div className={styles.mapColumn}><div className={styles.well}><SkeletonBox className={styles.mapSkeleton} /></div></div>
    <SkeletonRows count={5} className={styles.side} rowClassName={styles.tieRow}>
      <SkeletonText>#1 0x0000…0000</SkeletonText><SkeletonText>0.00%</SkeletonText>
    </SkeletonRows>
  </div></SkeletonRegion>;
}

/** The map in a dialog on desktop and a sheet on phones, opened from `trigger` (a `KitSheetTrigger`) or by the screen through `open`. */
export function LinkedWalletsOverlay({ read, units, trigger, open: held, onOpenChange, finalFocus }: Readonly<{
  read: LinksRead; units: LinkedUnits; trigger?: ReactNode;
  /** Optional control, so a screen can read only while it is open. */
  open?: boolean; onOpenChange?: (open: boolean) => void;
  /** Where focus goes on close when there is no `trigger` to return to. */
  finalFocus?: RefObject<HTMLElement | null>;
}>) {
  const phone = usePhoneLayout();
  const [own, setOwn] = useState(false);
  const body = <LinksBody read={read} units={units} />;
  return <KitSheet open={held ?? own} onOpenChange={onOpenChange ?? setOwn}>
    {trigger}
    {phone
      ? <KitSheetPopup finalFocus={finalFocus}><KitSheetHeader title={read.distributions ? "Wallet map" : "Connected wallets"} />{body}</KitSheetPopup>
      : <KitDialogPopup wide className={styles.dialog} finalFocus={finalFocus}><KitDialogHeader title={read.distributions ? "Wallet map" : "Connected wallets"} />{body}</KitDialogPopup>}
  </KitSheet>;
}

/** The Checks row's value: the figure in its band colour, what it is, and a chevron to the map. */
function CheckValue({ links }: Readonly<{ links: CoinLinks }>) {
  return <>
    <span className={styles.checkFigure}>{linkedFigure(links)}</span>
    {/* What it is and the chevron move under the figure together when the tile is narrow. */}
    <span className={styles.checkMore}>
      <span className={styles.checkDetail}>{linkedDetail(links)}</span>
      <ChevronIcon className={styles.checkChevron} aria-hidden="true" />
    </span>
  </>;
}

/**
 * The Checks card's Bundle row: whether a group of possibly linked wallets was found and its share, a
 * press away from the map, which says what the evidence is. `rowRef` lets the screen read
 * once it is in view; `open` lets it look wallet names up only once the map is open.
 */
export function LinkedCheckRow({ read, units, rowRef, open, onOpenChange }: Readonly<{
  read: LinksRead; units: LinkedUnits; rowRef?: Ref<HTMLDivElement>; open?: boolean; onOpenChange?: (open: boolean) => void;
}>) {
  const links = read.links;
  // A check with no answer is not shown: a coin the read does not cover, a read that failed, and a
  // coin with no holders to link draw no row rather than "Not available" or "Retry".
  if (read.uncovered || (!links && read.failed) || (links && !bundleAnswered(links))) return null;
  return <div ref={rowRef} data-state={links ? linkedState(links) : "none"}>
    <dt>Bundle</dt>
    <dd>{links
      ? <LinkedWalletsOverlay read={read} units={units} open={open} onOpenChange={onOpenChange} trigger={<KitSheetTrigger render={<BoardAction surface="plain" className={styles.trigger} aria-label={`${linkedFigure(links)}. ${linkedDetail(links)}. Open the map`} />}><CheckValue links={links} /></KitSheetTrigger>} />
        : <><span aria-hidden="true">—</span><span className="sr">Loading</span></>}</dd>
  </div>;
}

export type HoldersView = "list" | "map";
const VIEWS = [{ value: "list", label: "List" }, { value: "map", label: "Map" }] as const;

/**
 * The Holders tab with a List/Map switch. The list stays mounted under the map, so its open rows
 * survive a look. The map takes the page's scroll, not the panel's (`data-holders-map`), so its
 * headline never scrolls away inside the card; the list's scroll position starts over after a look.
 */
export function HoldersMapSwitch({ view, onView, read, units, children, balances, activity }: Readonly<{
  activity?: ReactNode; balances?: ReactNode; view: HoldersView; onView: (view: HoldersView) => void; read: LinksRead; units: LinkedUnits; children: ReactNode;
}>) {
  const sample = read.distributions;
  const balancesOnly = balances && read.uncovered && !read.failed && !read.pending && sample &&
    !sample.failed && !sample.pending && !sample.snapshot;
  return <>
    <div className={styles.mapNav}>
      <Seg aria-label="Holders view" size="lg" tight items={VIEWS} value={view} onValueChange={onView} />
      {view === "map" && activity}
    </div>
    {view === "map" ? <div className={styles.holdersBody} data-holders-map="">{balancesOnly ? balances : <LinksBody read={read} units={units} />}</div> : null}
    <div className={styles.holdersBody} data-holders-list="" hidden={view === "map"}>{children}</div>
  </>;
}
