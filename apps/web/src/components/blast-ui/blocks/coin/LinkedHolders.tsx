"use client";

import { forceCollide, forceLink, forceSimulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { hierarchy, pack } from "d3-hierarchy";
import { select } from "d3-selection";
import { zoom as d3Zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { CoinLinks, HolderCluster, HolderLink, LinkedHolder, LinkProof } from "@blast/core/modules/launchpad-contract/links.ts";
import { atomsValue, countWords, shortAddress, shortQty } from "@blast/core/web/format.ts";
import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import { IconButton } from "#web/components/blast-ui/Button.tsx";
import { ChevronIcon, MinusIcon, PlusIcon, PreviousIcon, ReplayIcon } from "#web/components/blast-ui/Icons.tsx";
import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import styles from "./LinkedHolders.module.css";

/**
 * A coin's possibly linked holders: the verdict, the map and the groups behind it. Takes the
 * validated links read; fetches nothing.
 *
 * Read order: the largest group's share (one owner holding 18% is the risk, not three unrelated
 * groups summed), then that group on the map, then its row (holds, sold). Colour means one thing
 * each: series hues say which group (largest first), the band colour (warn, down) says how bad and
 * sits only on the verdict figure, and up/down flash only when a refresh changes a figure.
 *
 * The map is a picture; the group list beside it is the keyboard and screen-reader path.
 */

/** Bands on the largest group's share of supply, in basis points: clean under 5%, watch under 15%, risky at or above. */
export const LINKED_BANDS = [500n, 1_500n] as const;
export type LinkedState = "ok" | "watch" | "risk";

/** The group holding the most, or null with none. */
export function largestCluster(links: CoinLinks): HolderCluster | null {
  return links.clusters.reduce<HolderCluster | null>((top, cluster) => (top === null || cluster.balance > top.balance ? cluster : top), null);
}

export function linkedState(links: CoinLinks): LinkedState {
  const share = largestCluster(links)?.shareBps ?? 0n;
  return share < LINKED_BANDS[0] ? "ok" : share < LINKED_BANDS[1] ? "watch" : "risk";
}

/** The Checks figure: the largest group's share, or "None found" among the mapped holders. */
export function linkedFigure(links: CoinLinks): string {
  const top = largestCluster(links);
  return top ? bpsPercent(top.shareBps) : "None found";
}

/** Under the figure: what it is ("largest of 3 groups"), or the coverage when there is none. */
export function linkedDetail(links: CoinLinks): string {
  if (links.clusters.length === 0) return `top ${links.holders.length} holders`;
  return links.clusters.length === 1 ? "1 possible owner" : `largest of ${countWords(links.clusters.length, "group", "groups")}`;
}

/** The whole verdict in words, for names and the map's label. */
export function linkedHeadline(links: CoinLinks): string {
  const top = largestCluster(links);
  if (!top) return `No links found among the top ${links.holders.length} holders`;
  const all = links.clusters.length > 1 ? `; ${links.clusters.length} groups hold ${bpsPercent(links.linkedShareBps)} in all` : "";
  return `Possibly one owner holds ${bpsPercent(top.shareBps)} of supply${all}`;
}

/** Hue by share rank: the four largest groups get the data series in order, the rest one neutral. */
function seriesByCluster(links: CoinLinks): ReadonlyMap<number, string> {
  const ranked = [...links.clusters].sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : a.id - b.id));
  return new Map(ranked.map((cluster, rank) => [cluster.id, rank < 4 ? String(rank + 1) : "rest"]));
}

const linkKey = (link: HolderLink) => `${link.kind}:${link.from}:${link.to}`;

// ---------------------------------------------------------------------------------------------
// Layout: the circle pack seeds every position; linked wallets then settle on springs for a fixed
// number of ticks (no running simulation), and wallets placed by an earlier answer stay put.

const SIZE = 100;
const TICKS = 150;
/** Room between linked wallets, so the line and arrow between them read. */
const GAP = 4;

type Node = SimulationNodeDatum & { address: string; cluster: number | null; group: string; r: number };
type Edge = SimulationLinkDatum<Node> & { key: string; kind: HolderLink["kind"]; cluster: number };
type Placed = Readonly<{ nodes: readonly Node[]; edges: readonly Edge[] }>;
/** Where each wallet sat, and with whom (its group's members, or "" when unlinked). */
type Positions = Map<string, Readonly<{ x: number; y: number; group: string }>>;

function layout(links: CoinLinks, previous: Positions): Placed {
  type PackNode = { address?: string; cluster?: number | null; value?: number; children?: PackNode[] };
  const holders = new Map(links.holders.map((holder) => [holder.address, holder]));
  const value = (balance: bigint) => Math.max(atomsValue(balance, 0) ?? 0, 1);
  const groupOf = new Map(links.clusters.flatMap((cluster) => {
    const key = [...cluster.members].sort().join(",");
    return cluster.members.map((address) => [address, key] as const);
  }));
  const groups: PackNode[] = links.clusters.map((cluster) => ({
    children: cluster.members.map((address) => ({ address, cluster: cluster.id, value: value(holders.get(address)!.balance) })),
  }));
  const loose: PackNode[] = links.holders.filter((holder) => holder.cluster === null)
    .map((holder) => ({ address: holder.address, cluster: null, value: value(holder.balance) }));
  const root = hierarchy<PackNode>({ children: [...groups, ...loose] }).sum((node) => node.value ?? 0)
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const nodes: Node[] = pack<PackNode>().size([SIZE, SIZE]).padding((node) => (node.depth === 0 ? 0.8 : GAP))(root).leaves()
    .filter((leaf) => leaf.data.address)
    .map((leaf) => {
      const address = leaf.data.address!;
      const cluster = leaf.data.cluster ?? null;
      const group = groupOf.get(address) ?? "";
      const before = previous.get(address);
      // A wallet whose group changed settles again; one an earlier answer placed in the same group stays.
      const kept = before !== undefined && before.group === group ? before : undefined;
      const at = kept ?? { x: leaf.x, y: leaf.y };
      const pinned = cluster === null || kept !== undefined;
      return { address, cluster, group, r: leaf.r, x: at.x, y: at.y, ...(pinned ? { fx: at.x, fy: at.y } : {}) };
    });
  const byAddress = new Map(nodes.map((node) => [node.address, node]));
  const edges: Edge[] = links.links.map((link) => ({
    key: linkKey(link), kind: link.kind, cluster: holders.get(link.from)!.cluster!,
    source: byAddress.get(link.from)!, target: byAddress.get(link.to)!,
  }));
  if (nodes.some((node) => node.fx === undefined)) {
    const simulation = forceSimulation(nodes)
      .force("link", forceLink<Node, Edge>(edges).distance((edge) => (edge.source as Node).r + (edge.target as Node).r + GAP).strength(0.5))
      .force("collide", forceCollide<Node>((node) => node.r + 0.4))
      .stop();
    for (let tick = 0; tick < TICKS; tick += 1) simulation.tick();
  }
  for (const node of nodes) {
    node.x = Math.min(SIZE - node.r, Math.max(node.r, node.x ?? 0));
    node.y = Math.min(SIZE - node.r, Math.max(node.r, node.y ?? 0));
  }
  return { nodes, edges };
}

/** A line from edge to edge of the two bubbles, so the arrowhead lands on the receiver's rim. */
function segment(edge: Edge) {
  const a = edge.source as Node;
  const b = edge.target as Node;
  const dx = (b.x ?? 0) - (a.x ?? 0);
  const dy = (b.y ?? 0) - (a.y ?? 0);
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  return { x1: (a.x ?? 0) + ux * a.r, y1: (a.y ?? 0) + uy * a.r, x2: (b.x ?? 0) - ux * (b.r + 0.6), y2: (b.y ?? 0) - uy * (b.r + 0.6) };
}

// ---------------------------------------------------------------------------------------------

type DetailTab = "wallets" | "proof";
/** What the reader has open: a group (optionally at one link's proof) or one unlinked wallet. */
export type LinkedSelection =
  | Readonly<{ kind: "cluster"; anchor: string; tab: DetailTab; link?: string }>
  | Readonly<{ kind: "wallet"; address: string }>
  | null;

/** Changes the last refresh brought, so only they animate. */
type Fresh = Readonly<{ links: ReadonlySet<string>; members: ReadonlySet<string>; sold: ReadonlySet<string>; held: ReadonlySet<string> }>;
const NOTHING_FRESH: Fresh = { links: new Set(), members: new Set(), sold: new Set(), held: new Set() };

function freshBetween(before: CoinLinks | null, after: CoinLinks): Fresh {
  if (!before) return NOTHING_FRESH;
  const oldLinks = new Set(before.links.map(linkKey));
  const oldMembers = new Set(before.holders.filter((holder) => holder.cluster !== null).map((holder) => holder.address));
  const oldCluster = (address: string) => {
    const holder = before.holders.find((row) => row.address === address);
    return holder?.cluster == null ? null : before.clusters[holder.cluster] ?? null;
  };
  const sold = new Set<string>();
  const held = new Set<string>();
  for (const cluster of after.clusters) {
    const previous = oldCluster(cluster.members[0]!);
    if (!previous) continue;
    if (previous.soldMeme !== cluster.soldMeme) sold.add(cluster.members[0]!);
    if (previous.shareBps !== cluster.shareBps) held.add(cluster.members[0]!);
  }
  return {
    links: new Set(after.links.map(linkKey).filter((key) => !oldLinks.has(key))),
    members: new Set(after.holders.filter((holder) => holder.cluster !== null && !oldMembers.has(holder.address)).map((holder) => holder.address)),
    sold,
    held,
  };
}

export function BubbleMap({ links, placed, series, selectedCluster, selectedWallet, fresh, onSelect, onBusy }: Readonly<{
  links: CoinLinks; placed: Placed; series: ReadonlyMap<number, string>;
  selectedCluster: number | null; selectedWallet: string | null; fresh: Fresh;
  onSelect: (selection: LinkedSelection) => void;
  /** True while the pointer rests on a bubble or holds the map: refreshes wait until it lets go. */
  onBusy: (busy: boolean) => void;
}>) {
  const svg = useRef<SVGSVGElement>(null);
  const scene = useRef<SVGGElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const transform = useRef<ZoomTransform>(zoomIdentity);
  // Marker ids are per map: the Checks dialog and the Holders tab can both show one.
  const markers = `linked-${useId().replace(/[^\w-]/g, "")}`;
  const [hover, setHover] = useState<string | null>(null);
  const hovered = hover === null ? undefined : placed.nodes.find((each) => each.address === hover);
  const holders = useMemo(() => new Map(links.holders.map((holder) => [holder.address, holder])), [links]);
  const rank = useMemo(() => new Map(links.holders.map((holder, index) => [holder.address, index + 1])), [links]);

  // Busy is a bubble under the pointer or a gesture in progress, tracked apart so one ending does not clear the other.
  const busy = useRef({ hover: false, gesture: false });
  const setBusy = useCallback((part: "hover" | "gesture", on: boolean) => {
    busy.current[part] = on;
    onBusy(busy.current.hover || busy.current.gesture);
  }, [onBusy]);

  // The hover label sits over its bubble wherever the zoom has put it (CSSOM: no inline style in HTML).
  const hoveredNode = useRef<Node | undefined>(undefined);
  const placeTip = useCallback(() => {
    const node = hoveredNode.current;
    if (!node || !tip.current) return;
    const [x, y] = transform.current.apply([node.x ?? 0, (node.y ?? 0) - node.r]);
    tip.current.style.left = `${x}%`;
    tip.current.style.top = `${y}%`;
  }, []);
  useLayoutEffect(() => {
    hoveredNode.current = hovered;
    placeTip();
  }, [hovered, placeTip]);

  // Zoom and pan as one transform on the scene, written straight to the DOM: no render per frame.
  // The wheel zooms only with Ctrl or Cmd (a trackpad pinch sends Ctrl), so the page still scrolls
  // over the map; one finger pans only once zoomed in, so a phone sheet still scrolls.
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const behavior = d3Zoom<SVGSVGElement, unknown>().scaleExtent([1, 6]).translateExtent([[0, 0], [SIZE, SIZE]])
      .filter((event: MouseEvent & TouchEvent & WheelEvent) => {
        if (event.type === "wheel") return event.ctrlKey || event.metaKey;
        if (event.type.startsWith("touch")) return event.touches.length > 1 || transform.current.k > 1;
        return !event.button;
      })
      .on("start", () => setBusy("gesture", true))
      .on("end", () => setBusy("gesture", false))
      .on("zoom", (event: { transform: ZoomTransform }) => {
        transform.current = event.transform;
        scene.current?.setAttribute("transform", event.transform.toString());
        element.toggleAttribute("data-zoomed", event.transform.k > 1);
        placeTip();
      });
    zoomer.current = behavior;
    const selection = select(element).call(behavior).on("dblclick.zoom", null);
    selection.on("dblclick", () => selection.call(behavior.transform, zoomIdentity));
    return () => void selection.on(".zoom", null).on("dblclick", null);
  }, [setBusy, placeTip]);

  const zoomBy = (factor: number) => {
    if (svg.current && zoomer.current) select(svg.current).call(zoomer.current.scaleBy, factor);
  };
  const fit = () => {
    if (svg.current && zoomer.current) select(svg.current).call(zoomer.current.transform, zoomIdentity);
  };
  const hoveredHolder = hover === null ? undefined : holders.get(hover);
  const dimmed = (cluster: number | null, address: string) =>
    (selectedCluster !== null && cluster !== selectedCluster) || (selectedWallet !== null && address !== selectedWallet);

  return <div className={styles.well}>
    <svg ref={svg} className={styles.map} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={linkedHeadline(links)}
      onPointerLeave={() => { setHover(null); setBusy("hover", false); }}
      onClick={(event) => { if (event.target === event.currentTarget) onSelect(null); }}>
      <defs>
        {["1", "2", "3", "4", "rest", "none"].map((name) => <marker key={name} id={`${markers}-${name}`} viewBox="0 0 6 6" refX="5" refY="3"
          markerWidth="2.4" markerHeight="2.4" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path d="M0 0L6 3L0 6z" className={styles.arrow} data-series={name} />
        </marker>)}
      </defs>
      <g ref={scene}>
        {placed.edges.map((edge) => {
          const line = segment(edge);
          const on = selectedCluster === edge.cluster;
          const name = on ? series.get(edge.cluster) ?? "rest" : "none";
          return <g key={edge.key} className={styles.edge} data-on={on ? "" : undefined} data-new={fresh.links.has(edge.key) ? "" : undefined}
            onClick={() => onSelect({ kind: "cluster", anchor: (edge.source as Node).address, tab: "proof", link: edge.key })}>
            <line {...line} className={styles.hit} />
            <line {...line} className={styles.line} data-series={name} data-kind={edge.kind} markerEnd={`url(#${markers}-${name})`} />
          </g>;
        })}
        {placed.nodes.map((node) => <circle key={node.address} cx={node.x} cy={node.y} r={node.r}
          className={styles.bubble}
          data-series={node.cluster === null ? "none" : series.get(node.cluster) ?? "rest"}
          data-dim={dimmed(node.cluster, node.address) ? "" : undefined}
          data-hover={hover === node.address ? "" : undefined}
          data-new={fresh.members.has(node.address) ? "" : undefined}
          onPointerEnter={() => { setHover(node.address); setBusy("hover", true); }}
          onPointerLeave={() => { setHover(null); setBusy("hover", false); }}
          onClick={() => onSelect(node.cluster === null
            ? { kind: "wallet", address: node.address }
            : { kind: "cluster", anchor: node.address, tab: "wallets" })} />)}
      </g>
    </svg>
    {hoveredHolder ? <div ref={tip} className={styles.tip} aria-hidden="true"
      data-series={hoveredHolder.cluster === null ? "none" : series.get(hoveredHolder.cluster) ?? "rest"}>
      <span className={styles.tipRank}>#{rank.get(hoveredHolder.address)}</span>
      <span className={styles.mono}>{shortAddress(hoveredHolder.address)}</span>
      <b>{bpsPercent(hoveredHolder.shareBps)}</b>
    </div> : null}
    {/* Fit comes first, so appearing once zoomed it does not move Zoom in and out. */}
    <div className={styles.zoom}>
      <IconButton className={styles.fit} aria-label="Fit the map" onClick={fit}><ReplayIcon /></IconButton>
      <IconButton aria-label="Zoom in" onClick={() => zoomBy(1.6)}><PlusIcon /></IconButton>
      <IconButton aria-label="Zoom out" onClick={() => zoomBy(1 / 1.6)}><MinusIcon /></IconButton>
    </div>
  </div>;
}

// ---------------------------------------------------------------------------------------------

const KIND_WORDS: Readonly<Record<HolderLink["kind"], string>> = {
  transfer: "sent coins to",
  sent_for: "bought or claimed for",
  gas: "paid gas for",
};

function Proof({ proof }: Readonly<{ proof: LinkProof }>) {
  const url = useExplorerUrl("tx", proof.digest);
  const where = `checkpoint ${proof.checkpoint.toLocaleString("en-US")}`;
  if (proof.digest === null) return <span className={styles.proof}>Plain transfer at {where}</span>;
  if (!url) return <span className={styles.proof}>At {where}</span>;
  return <a className={styles.proof} href={url} target="_blank" rel="noreferrer">View transaction</a>;
}

function Address({ address }: Readonly<{ address: string }>) {
  const url = useExplorerUrl("account", address);
  const text = shortAddress(address);
  return url ? <a className={styles.address} href={url} target="_blank" rel="noreferrer" aria-label={`Wallet ${text}`}>{text}</a> : <code className={styles.address}>{text}</code>;
}

export type LinkedUnits = Readonly<{ symbol: string; decimals: number | null }>;

/** Sold share of what was bought, for the aligned column; past 100% (coins that arrived by transfer, then sold) it reads "100%+". */
function soldText(bps: bigint | null): string {
  if (bps === null) return "\u2014";
  return bps > 10_000n ? "100%+" : bpsPercent(bps);
}

/** The group rows: one grid so every Holds and Sold figure lines up, a dash where one is missing. */
function ClusterRows({ links, series, fresh, returnTo, onOpen }: Readonly<{
  links: CoinLinks; series: ReadonlyMap<number, string>; fresh: Fresh;
  /** The group just closed: its row takes focus again. */
  returnTo: string | null;
  onOpen: (cluster: HolderCluster) => void;
}>) {
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (returnTo === null) return;
    const anchor = links.clusters.find((cluster) => cluster.members.includes(returnTo))?.members[0];
    if (anchor) list.current?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(anchor)}"]`)?.focus({ preventScroll: true });
  }, [returnTo, links]);
  return <div className={styles.rows}>
    <div className={styles.rowHead} aria-hidden="true"><span /><span>Group</span><span>Holds</span><span>Sold</span></div>
    <ol ref={list} className={styles.clusters} aria-label="Possibly linked groups">
      {links.clusters.map((cluster) => {
        const anchor = cluster.members[0]!;
        return <li key={anchor}>
          <ButtonBase className={styles.row} data-anchor={anchor} onClick={() => onOpen(cluster)}
            aria-label={`${countWords(cluster.members.length, "wallet", "wallets")}, holds ${bpsPercent(cluster.shareBps)}, sold ${soldText(cluster.soldBps)}`}>
            <span className={styles.swatch} data-series={series.get(cluster.id) ?? "rest"} aria-hidden="true" />
            <span className={styles.rowName}>{countWords(cluster.members.length, "wallet", "wallets")}</span>
            <span className={styles.figure} data-new={fresh.held.has(anchor) ? "" : undefined}>{bpsPercent(cluster.shareBps)}</span>
            <span className={styles.figure} data-new={fresh.sold.has(anchor) ? "" : undefined}>{soldText(cluster.soldBps)}</span>
          </ButtonBase>
        </li>;
      })}
    </ol>
  </div>;
}

function ClusterDetail({ links, cluster, series, units, tab, link, fresh, onTab, onBack }: Readonly<{
  links: CoinLinks; cluster: HolderCluster; series: ReadonlyMap<number, string>; units: LinkedUnits;
  tab: DetailTab; link: string | undefined; fresh: Fresh; onTab: (tab: DetailTab) => void; onBack: () => void;
}>) {
  const holders = new Map(links.holders.map((holder) => [holder.address, holder]));
  const members = cluster.members.map((address) => holders.get(address)!);
  const evidence = links.links.filter((each) => cluster.members.includes(each.from) || cluster.members.includes(each.to));
  const bought = units.decimals === null ? null : atomsValue(cluster.boughtMeme, units.decimals);
  const anchor = cluster.members[0]!;
  return <div className={styles.detail}>
    <BackButton onBack={onBack} />
    <div className={styles.detailHead}>
      <span className={styles.swatch} data-series={series.get(cluster.id) ?? "rest"} aria-hidden="true" />
      <span className={styles.rowName}>{countWords(cluster.members.length, "wallet", "wallets")}, possibly one owner</span>
    </div>
    <dl className={styles.facts}>
      <div><dt>Holds</dt><dd data-new={fresh.held.has(anchor) ? "" : undefined}>{bpsPercent(cluster.shareBps)}</dd></div>
      <div><dt>Bought</dt><dd>{bought !== null && bought > 0 ? <>{shortQty(bought)}&nbsp;<span className="ticker">${units.symbol}</span></> : "\u2014"}</dd></div>
      <div><dt>Sold</dt><dd data-new={fresh.sold.has(anchor) ? "" : undefined}>{cluster.soldBps !== null && cluster.soldBps > 10_000n ? "More than bought" : soldText(cluster.soldBps)}</dd></div>
    </dl>
    <SegTabs size="sm" aria-label="Group details" value={tab} onValueChange={onTab}
      items={[{ value: "wallets", label: "Wallets" }, { value: "proof", label: `Evidence · ${evidence.length}` }]} />
    {tab === "wallets"
      ? <ul className={styles.members} aria-label="Wallets">
        {members.map((holder) => <li key={holder.address}>
          <Address address={holder.address} />
          <span className={styles.badgeSlot}>{holder.bundled ? <span className={styles.badge}>Bundled</span> : null}</span>
          <span className={styles.share}>{bpsPercent(holder.shareBps)}</span>
        </li>)}
      </ul>
      : <ul className={styles.evidence} aria-label="Why they are possibly linked">
        {evidence.map((each) => {
          const key = linkKey(each);
          return <li key={key} data-on={key === link ? "" : undefined}>
            <span><Address address={each.from} /> {KIND_WORDS[each.kind]} <Address address={each.to} />{each.count > 1 ? <span className={styles.count}> · {countWords(each.count, "time", "times")}</span> : null}</span>
            <Proof proof={each.last} />
          </li>;
        })}
      </ul>}
  </div>;
}

/** Back to the group list; it takes focus when a detail opens, so the keyboard stays in place. */
function BackButton({ onBack }: Readonly<{ onBack: () => void }>) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return <ButtonBase ref={ref} className={styles.back} onClick={onBack}><PreviousIcon aria-hidden="true" />All groups</ButtonBase>;
}

function WalletDetail({ holder, rank, onBack }: Readonly<{ holder: LinkedHolder; rank: number; onBack: () => void }>) {
  return <div className={styles.detail}>
    <BackButton onBack={onBack} />
    <div className={styles.detailHead}><span className={styles.tipRank}>#{rank}</span><Address address={holder.address} /></div>
    <dl className={styles.facts}>
      <div><dt>Holds</dt><dd>{bpsPercent(holder.shareBps)}</dd></div>
      <div><dt>Linked</dt><dd>None found</dd></div>
    </dl>
  </div>;
}

/** "Updated 12s ago", ticking each second from the read's time. */
function Updated({ at }: Readonly<{ at: number }>) {
  // Starts at the read's own time so the server and the first client render agree, then ticks.
  const [now, setNow] = useState(at);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  const seconds = Math.max(0, Math.round((now - at) / 1_000));
  return <span className={styles.updated}>Updated {seconds < 60 ? `${seconds}s` : `${Math.round(seconds / 60)}m`} ago</span>;
}

/**
 * The whole view. A refresh that lands while the pointer rests on the map waits until it leaves, so
 * nothing moves under the cursor; wallets an earlier answer placed keep their place.
 */
export function LinkedHolders({ links, units, updatedAt = null }: Readonly<{ links: CoinLinks; units: LinkedUnits; updatedAt?: number | null }>) {
  // Each answer is laid out once, from where the last one left every wallet.
  const [view, setView] = useState<Readonly<{ shown: CoinLinks; fresh: Fresh; placed: Placed }>>(() => ({ shown: links, fresh: NOTHING_FRESH, placed: layout(links, new Map()) }));
  const busy = useRef(false);
  const pending = useRef<CoinLinks | null>(null);
  const show = useMemo(() => (next: CoinLinks) => setView((before) => (before.shown === next ? before : {
    shown: next,
    fresh: freshBetween(before.shown, next),
    placed: layout(next, new Map(before.placed.nodes.map((node) => [node.address, { x: node.x ?? 0, y: node.y ?? 0, group: node.group }]))),
  })), []);
  useEffect(() => {
    if (busy.current) pending.current = links;
    else show(links);
  }, [links, show]);
  const onBusy = useMemo(() => (next: boolean) => {
    busy.current = next;
    if (!next && pending.current) {
      const waiting = pending.current;
      pending.current = null;
      show(waiting);
    }
  }, [show]);

  const { shown, fresh, placed } = view;
  // A refresh's news plays once; cleared after, so a remount does not replay it.
  useEffect(() => {
    if (fresh === NOTHING_FRESH) return;
    const timer = setTimeout(() => setView((before) => (before.fresh === fresh ? { ...before, fresh: NOTHING_FRESH } : before)), 1_500);
    return () => clearTimeout(timer);
  }, [fresh]);
  const series = useMemo(() => seriesByCluster(shown), [shown]);

  const top = largestCluster(shown);
  // Cluster ids are per answer, so an open group is held by one of its wallets and found again in each refresh.
  const [selection, setSelection] = useState<LinkedSelection>(null);
  const openCluster = selection?.kind === "cluster" ? shown.clusters.find((cluster) => cluster.members.includes(selection.anchor)) ?? null : null;
  const openWallet = selection?.kind === "wallet" ? shown.holders.find((holder) => holder.address === selection.address) ?? null : null;
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const back = () => {
    setReturnTo(selection?.kind === "cluster" ? selection.anchor : null);
    setSelection(null);
  };

  return <div className={styles.frame}><div className={styles.view}>
    <div className={styles.head}>
      {top
        ? <p className={styles.headline}>Possibly one owner holds <b data-state={linkedState(shown)}>{bpsPercent(top.shareBps)}</b> of supply</p>
        : <p className={styles.headline}>{linkedHeadline(shown)}</p>}
      {top && shown.clusters.length > 1 ? <p className={styles.subline}>{shown.clusters.length} groups hold {bpsPercent(shown.linkedShareBps)} in all</p> : null}
      {updatedAt !== null ? <Updated at={updatedAt} /> : null}
    </div>
    <BubbleMap links={shown} placed={placed} series={series} fresh={fresh} onBusy={onBusy}
      selectedCluster={openCluster?.id ?? null} selectedWallet={openWallet?.address ?? null} onSelect={setSelection} />
    <div className={styles.side}>
      {openCluster && selection?.kind === "cluster"
        ? <ClusterDetail links={shown} cluster={openCluster} series={series} units={units} fresh={fresh}
          tab={selection.tab} link={selection.link} onBack={back}
          onTab={(tab) => setSelection({ ...selection, tab, link: undefined })} />
        : openWallet
          ? <WalletDetail holder={openWallet} rank={shown.holders.indexOf(openWallet) + 1} onBack={back} />
          : shown.clusters.length > 0
            ? <ClusterRows links={shown} series={series} fresh={fresh} returnTo={returnTo} onOpen={(cluster) => setSelection({ kind: "cluster", anchor: cluster.members[0]!, tab: "wallets" })} />
            : null}
      <p className={styles.note}>Possibly one owner, not proof: coins sent between wallets, buys for another wallet and paid gas, among the top {shown.holders.length} holders.</p>
    </div>
  </div></div>;
}

/** The Checks row's value: the figure in its band colour, what it is, and a chevron to the map. */
export function LinkedCheckValue({ links }: Readonly<{ links: CoinLinks }>) {
  return <>
    <span className={styles.checkFigure}>{linkedFigure(links)}</span>
    <span className={styles.checkDetail}>{linkedDetail(links)}</span>
    <ChevronIcon className={styles.checkChevron} aria-hidden="true" />
  </>;
}

export const LINKED_TRIGGER_CLASS = styles.trigger;
/** Wide enough on desktop for the map and the groups side by side. */
export const LINKED_DIALOG_CLASS = styles.dialog;
