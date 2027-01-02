"use client";

import { Activity, useEffect, useState, type ReactNode, type Ref, type RefObject } from "react";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { NO_VALUE } from "@blast/core/web/format.ts";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { ChevronIcon } from "#web/components/blast-ui/Icons.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitWindow, KitWindowPopup, KitWindowTrigger } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { SkeletonBox, SkeletonLine, SkeletonRegion, SkeletonRows, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import sourceStyles from "./DistributionMap.module.css";
import { share } from "./distribution-model.ts";
import { HoldersTools } from "./holders-tools.ts";
import { bundleAnswered, bundleShown, lapsed, linkedDetail, linkedFigure, linkedState, type LinkedUnits, type LinksRead } from "./linked-holders.ts";
import type { MapView } from "./map-view.ts";
import { linkedMaps, type LinkedMaps } from "./linked-maps-code.ts";
import { MapWell, useMapShape } from "./MapWell.tsx";
import { SupplySplit, type SupplyPart } from "./SupplySplit.tsx";
import styles from "./LinkedHolders.module.css";

const NO_PARTS: readonly SupplyPart[] = [];

const ZERO = 0n;

/**
 * Where a coin page shows its possibly linked wallets: a Checks row that opens the map, the map
 * behind any trigger (a dialog on desktop, a sheet on phones), and the Holders tab's List/Map
 * switch. Each takes the screen's links read (`LinksRead`); none fetches.
 */

type BodyProps = Readonly<{
  read: LinksRead; units: LinkedUnits;
  /** What a shared link opens first. */
  initial?: MapView;
  /** What the reader opened or filtered, for a page that keeps it in its address. */
  onShown?: (view: MapView) => void;
}>;

function LinksBody(props: BodyProps) {
  const { code: maps, failed } = linkedMaps.useCode();
  const sources = props.read.distributions;
  useEffect(() => { void linkedMaps.load(); }, []);
  if (failed) return <MapFailed retry={() => void linkedMaps.load()} />;
  if (!maps) return <MapLoading />;
  if (!sources) return <Ownership {...props} maps={maps} />;
  return <MapViews key={sources.coin} {...props} maps={maps} sources={sources} />;
}

type DrawnProps = BodyProps & Readonly<{ maps: LinkedMaps }>;
type MapProps = DrawnProps & Readonly<{ sources: NonNullable<LinksRead["distributions"]> }>;

function DistributionBody({ read, units, sources, maps: { DistributionMap } }: MapProps) {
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

function MapViews({ read, units, sources, maps, initial, onShown }: MapProps) {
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
        <span className={sourceStyles.summary} data-past={onPastDay(read) || undefined}>Recipients hold {share(held, snapshot.originalSupply)} of launch supply · {snapshot.coverage.status === "partial" ? "Partial history" : "Sample"}</span>}
    </div>}
    {/* Out of sight it keeps what is open and stops reading. */}
    <Activity mode={view === "links" && sources.active !== false ? "visible" : "hidden"}><Ownership read={read} units={units} maps={maps} initial={initial} onShown={onShown} /></Activity>
    {view === "sources" && <DistributionBody read={read} units={units} sources={sources} maps={maps} />}
  </div>;
}

/** Whether the reader has the map on a past day: what is about now steps aside. */
const onPastDay = ({ days }: LinksRead) => days !== undefined && days.day !== null;

function MapFailed({ retry }: Readonly<{ retry: () => void }>) {
  return <EmptyState role="alert" title="Connected wallets couldn’t load" action={<KitButton size="lg" onClick={retry}>Retry</KitButton>} />;
}

function Ownership({ read, units, maps: { LinkedHolders }, initial, onShown }: DrawnProps) {
  const links = read.days?.links ?? read.links;
  if (links) return <LinkedHolders links={links} units={{ ...units, mainnet: read.mainnet }} updatedAt={read.updatedAt} names={read.names} dev={read.dev} initial={initial} onShown={onShown} days={read.days} />;
  if (read.uncovered) return <EmptyState title="Connected wallets aren’t available for this coin yet" />;
  if (read.failed) return <MapFailed retry={read.retry} />;
  return <MapLoading />;
}

/** The answer's own frame, headline, map and rows, so nothing moves when the read lands. */
function MapLoading() {
  const { box, shape } = useMapShape();
  return <SkeletonRegion label="Loading linked wallets" className={styles.frame}><div className={styles.view} data-whole="" aria-hidden="true">
    <div className={styles.head}>
      <dl className={styles.figures}>
        <div><dt>Largest linked group</dt><dd><SkeletonText>0.00%</SkeletonText></dd></div>
        <div><dt>Sold of buys</dt><dd><SkeletonText>00.00%</SkeletonText></dd></div>
      </dl>
    </div>
    <div className={styles.toolsWait} />
    <div className={styles.mapColumn}>
      <div ref={box}><MapWell shape={shape}><SkeletonBox className={styles.mapSkeleton} /></MapWell></div>
      <div className={styles.legend}>
        <SupplySplit parts={NO_PARTS} />
        <div className={styles.meta}><SkeletonText>Other top 200 00.00% Services 0.00%</SkeletonText></div>
      </div>
    </div>
    <SkeletonRows count={5} className={styles.side} rowClassName={styles.tieRow}>
      <SkeletonText>#1 0x0000…0000</SkeletonText><SkeletonText>0.00%</SkeletonText>
    </SkeletonRows>
  </div></SkeletonRegion>;
}

/** The map in a dialog on desktop and a sheet on phones, opened from `trigger` (a `KitWindowTrigger`) or by the screen through `open`. */
export function LinkedWalletsOverlay({ read, units, trigger, open: held, onOpenChange, finalFocus }: Readonly<{
  read: LinksRead; units: LinkedUnits; trigger?: ReactNode;
  /** Optional control, so a screen can read only while it is open. */
  open?: boolean; onOpenChange?: (open: boolean) => void;
  /** Where focus goes on close when there is no `trigger` to return to. */
  finalFocus?: RefObject<HTMLElement | null>;
}>) {
  const [own, setOwn] = useState(false);
  function change(next: boolean) {
    // It opens on now, whatever day it was left on.
    if (!next) read.days?.choose(null);
    (onOpenChange ?? setOwn)(next);
  }
  return <KitWindow open={held ?? own} onOpenChange={change}>
    {trigger}
    <KitWindowPopup wide className={styles.dialog} finalFocus={finalFocus} title={read.distributions ? "Wallet map" : "Connected wallets"}>
      <LinksBody read={read} units={units} />
    </KitWindowPopup>
  </KitWindow>;
}

/** The Checks row's value: the figure in its band colour, what it is, and a chevron to the map. */
function CheckValue({ links, takenBack }: Readonly<{ links: CoinLinks; takenBack: boolean }>) {
  return <>
    <span className={styles.checkFigure}>{linkedFigure(links, takenBack)}</span>
    {/* What it is and the chevron move under the figure together when the tile is narrow. */}
    <span className={styles.checkMore}>
      <span className={styles.checkDetail}>{linkedDetail(links, takenBack)}</span>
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
  // A check with nothing to judge is not shown: a coin the read does not cover, a read that failed, and a
  // coin with few or no holders to link draw no row rather than "Not available" or "Retry". An answer that
  // read only part of the history keeps its row, says how far it got, and takes no band. So does one that is
  // too old to say that there is none.
  if (read.uncovered || (!links && read.failed) || (links && !bundleShown(read))) return null;
  const takenBack = lapsed(read);
  const figure = links && linkedFigure(links, takenBack);
  return <div ref={rowRef} data-state={links && bundleAnswered(read) ? linkedState(links) : "none"}>
    <dt>Bundle</dt>
    <dd>{links
      ? <LinkedWalletsOverlay read={read} units={units} open={open} onOpenChange={onOpenChange} trigger={<KitWindowTrigger render={<BoardAction surface="plain" className={styles.trigger} aria-label={`${figure === NO_VALUE ? "No answer yet" : figure}. ${linkedDetail(links, takenBack)}. Open the map`} />}><CheckValue links={links} takenBack={takenBack} /></KitWindowTrigger>} />
        : <SkeletonLine label="Loading" />}</dd>
  </div>;
}

export type HoldersView = "list" | "map";
const VIEWS = [{ value: "list", label: "List" }, { value: "map", label: "Map" }] as const;

/**
 * The Holders tab with a List/Map switch. The list stays mounted under the map, so its open rows
 * survive a look. The map takes the page's scroll, not the panel's (`data-holders-map`), so its
 * headline never scrolls away inside the card; the list's scroll position starts over after a look.
 */
export function HoldersMapSwitch({ view, onView, read, units, children, balances, counting = false, activity, arrival, onShown, ref }: Omit<BodyProps, "initial"> & Readonly<{
  /** The map the page's address named, and which visit that was: a new one opens the map afresh. */
  arrival?: Readonly<{ id: number; view: MapView | null }>;
  /** The row with the switch, for a page that scrolls to the map. */
  ref?: Ref<HTMLDivElement>;
  /** The coin's holders are still being counted: `balances` says so, also when a history read failed. */
  counting?: boolean;
  activity?: ReactNode; balances?: ReactNode; view: HoldersView; onView: (view: HoldersView) => void; children: ReactNode;
}>) {
  const sample = read.distributions;
  const missing = read.uncovered && !read.failed && !read.pending && sample &&
    !sample.failed && !sample.pending && !sample.snapshot;
  const balancesOnly = balances && (counting || missing);
  const [tools, setTools] = useState<HTMLElement | null>(null);
  return <HoldersTools value={tools}>
    <div ref={ref} className={styles.mapNav} data-past={onPastDay(read) || undefined}>
      <div ref={setTools} className={styles.listTools} hidden={view === "map"} />
      {view === "map" && activity}
      <Seg aria-label="Holders view" size="sm" tight items={VIEWS} value={view} onValueChange={onView} />
    </div>
    {view === "map" ? <div className={styles.holdersBody} data-holders-map="">{balancesOnly ? balances : <LinksBody key={arrival?.id} read={read} units={units} initial={arrival?.view ?? undefined} onShown={onShown} />}</div> : null}
    <div className={styles.holdersBody} data-holders-list="" hidden={view === "map"}>{children}</div>
  </HoldersTools>;
}
