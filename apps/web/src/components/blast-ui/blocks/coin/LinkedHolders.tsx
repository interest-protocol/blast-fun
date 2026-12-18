"use client";

import { forceCollide, forceLink, forceSimulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { hierarchy, pack } from "d3-hierarchy";
import { select } from "d3-selection";
import "d3-transition";
import { zoom as d3Zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import Link from "next/link";
import { flushSync } from "react-dom";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { CoinLinks, HolderCluster, HolderLink, LinkedHolder } from "@blast/core/modules/launchpad-contract/links.ts";
import { atomsValue, countWords, localDay, shortAddress, shortQty } from "@blast/core/web/format.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { IconButton, IconButtonLink } from "#web/components/blast-ui/kit/IconButton.tsx";
import { ExternalIcon, LinkIcon, MapIcon, MinusIcon, PlusIcon, PreviousIcon, ReplayIcon } from "#web/components/blast-ui/Icons.tsx";
import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { T3 } from "#web/components/blast-ui/motion-tokens.ts";
import { useExplorerUrl, useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { largestCluster, linkedHeadline, linkedState, soldFact, soldText, unlinkedLine, type LinkedUnits } from "./linked-holders.ts";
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
 * The map is a picture; the group list beside it is the keyboard and screen-reader path. Wallets
 * are named only by SuiNS (on-chain), from the `names` the screen resolved; each opens its wallet page.
 */

/** Hue by share rank: the four largest groups get the data series in order, the rest one neutral. */
function seriesByCluster(links: CoinLinks): ReadonlyMap<number, string> {
  const ranked = [...links.clusters].sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : a.id - b.id));
  return new Map(ranked.map((cluster, rank) => [cluster.id, rank < 4 ? String(rank + 1) : "rest"]));
}

const linkKey = (link: HolderLink) => `${link.kind}:${link.coinType}:${link.from}:${link.to}`;

// ---------------------------------------------------------------------------------------------
// Layout: the circle pack seeds every position; linked wallets then settle on springs for a fixed
// number of ticks (no running simulation), and wallets placed by an earlier answer stay put.

const SIZE = 100;
/** The marble's light, from the highlight to the rim. */
const MARBLE_STOPS = [["0%", "hot"], ["14%", "light"], ["52%", "base"], ["88%", "deep"], ["100%", "rim"]] as const;
const TICKS = 150;
/** Room between linked wallets, so the line and arrow between them read. */
const GAP = 4;

type Node = SimulationNodeDatum & { address: string; cluster: number | null; group: string; r: number };
type Edge = SimulationLinkDatum<Node> & { key: string; kind: HolderLink["kind"]; cluster: number };
/** The drawn wallets and links, and how many unlinked wallets were too small to draw. */
type Placed = Readonly<{ nodes: readonly Node[]; edges: readonly Edge[]; dust: number }>;
/** An unlinked wallet under one basis point (0.01%) is a speck: counted under the map, not drawn. */
const DUST_BPS = 1n;
/** ...unless leaving them out would leave fewer bubbles than this. */
const MIN_DRAWN = 3;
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
  const unlinked = links.holders.filter((holder) => holder.cluster === null);
  const visible = unlinked.filter((holder) => holder.shareBps >= DUST_BPS);
  // Linked wallets are always drawn, dust or not: the group is the finding.
  const drawn = links.clusters.length > 0 || visible.length >= MIN_DRAWN ? visible : unlinked;
  const loose: PackNode[] = drawn.map((holder) => ({ address: holder.address, cluster: null, value: value(holder.balance) }));
  // Groups first, then the rest by size: the pack lays siblings out from the centre in order, so the
  // linked wallets sit in the middle of the map rather than wherever their size would put them.
  const root = hierarchy<PackNode>({ children: [...groups, ...loose] }).sum((node) => node.value ?? 0)
    .sort((a, b) => Number(Boolean(b.data.children)) - Number(Boolean(a.data.children)) || (b.value ?? 0) - (a.value ?? 0));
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
  return { nodes, edges, dust: unlinked.length - drawn.length };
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

/** Where each coloured group's share chip sits: over its topmost wallet, or under its lowest one near the top edge. */
type GroupLabel = Readonly<{ anchor: string; cluster: number; series: string; share: string; x: number; y: number; below: boolean }>;
const LABEL_ROOM = 9;

function groupLabels(links: CoinLinks, placed: Placed, series: ReadonlyMap<number, string>): GroupLabel[] {
  const byAddress = new Map(placed.nodes.map((node) => [node.address, node]));
  return links.clusters.flatMap((cluster) => {
    const hue = series.get(cluster.id);
    if (hue === undefined || hue === "rest") return [];
    const nodes = cluster.members.flatMap((address) => byAddress.get(address) ?? []);
    if (nodes.length === 0) return [];
    const top = Math.min(...nodes.map((node) => (node.y ?? 0) - node.r));
    const below = top < LABEL_ROOM;
    const x = nodes.reduce((sum, node) => sum + (node.x ?? 0), 0) / nodes.length;
    const y = below ? Math.max(...nodes.map((node) => (node.y ?? 0) + node.r)) : top;
    return [{ anchor: cluster.members[0]!, cluster: cluster.id, series: hue, share: bpsPercent(cluster.shareBps), x, y, below }];
  });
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
  const oldClusterOf = new Map(before.holders.map((holder) => [holder.address, holder.cluster] as const));
  const oldCluster = (address: string) => {
    const id = oldClusterOf.get(address);
    return id == null ? null : before.clusters[id] ?? null;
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

/** Zoom limits: out to half the fit (the scene centres itself), in to six times. */
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 6;
/** Zoomed in enough that one finger pans the map instead of scrolling the page. */
const PANS = 1.05;
/** A gesture ending this close to the fit snaps back to it, so the page scrolls over the map again. */
const SNAP = 0.08;
/** The strong ease-out (`--ease-std`) as a function, for the zoom buttons' transition. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Zoom and pan for the map. The wheel zooms only with Ctrl or Cmd (a trackpad pinch sends Ctrl), so
 * the page still scrolls over it; one finger pans only once zoomed in, so a phone sheet still scrolls.
 */
function mapZoom({ zoomed, onGesture, onZoom }: Readonly<{
  /** `byUser` is false for the buttons' own transitions, which have no pointer or wheel behind them. */
  zoomed: () => boolean; onGesture: (on: boolean, byUser: boolean) => void; onZoom: (transform: ZoomTransform) => void;
}>): ZoomBehavior<SVGSVGElement, unknown> {
  return d3Zoom<SVGSVGElement, unknown>().scaleExtent([MIN_ZOOM, MAX_ZOOM]).translateExtent([[0, 0], [SIZE, SIZE]])
    .filter((event: MouseEvent & TouchEvent & WheelEvent) => {
      if (event.type === "dblclick") return false; // the map's own double-click resets instead
      if (event.type === "wheel") return event.ctrlKey || event.metaKey;
      if (event.type.startsWith("touch")) return event.touches.length > 1 || zoomed();
      return !event.button;
    })
    .on("start", (event: { sourceEvent: unknown }) => onGesture(true, event.sourceEvent != null))
    .on("end", (event: { sourceEvent: unknown }) => onGesture(false, event.sourceEvent != null))
    .on("zoom", (event: { transform: ZoomTransform }) => onZoom(event.transform));
}

function BubbleMap({ links, placed, series, names, dev, selectedCluster, selectedWallet, fresh, onSelect, onBusy }: Readonly<{
  links: CoinLinks; placed: Placed; series: ReadonlyMap<number, string>;
  names: ReadonlyMap<string, string>; dev: string | null;
  selectedCluster: number | null; selectedWallet: string | null; fresh: Fresh;
  onSelect: (selection: LinkedSelection) => void;
  /** True while the pointer rests on a bubble or holds the map: refreshes wait until it lets go. */
  onBusy: (busy: boolean) => void;
}>) {
  const svg = useRef<SVGSVGElement>(null);
  const scene = useRef<SVGGElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const transform = useRef<ZoomTransform>(zoomIdentity);
  const shares = useRef<HTMLDivElement>(null);
  /** Where the buttons are taking the zoom, so a second press builds on the first instead of its midpoint. */
  const target = useRef<number | null>(null);
  // Marker ids are per map: the Checks dialog and the Holders tab can both show one.
  const markers = `linked-${useId().replace(/[^\w-]/g, "")}`;
  const [hover, setHover] = useState<string | null>(null);
  const hovered = hover === null ? undefined : placed.nodes.find((each) => each.address === hover);
  const holders = useMemo(() => new Map(links.holders.map((holder) => [holder.address, holder])), [links]);
  const rank = useMemo(() => new Map(links.holders.map((holder, index) => [holder.address, index + 1])), [links]);

  // Busy is a bubble under the pointer or a gesture in progress, tracked apart so one ending does not clear the other.
  const busy = useRef({ hover: false, gesture: false });
  const setBusy = (part: "hover" | "gesture", on: boolean) => {
    busy.current[part] = on;
    onBusy(busy.current.hover || busy.current.gesture);
  };
  const onGesture = useEffectEvent((on: boolean, byUser: boolean) => {
    setBusy("gesture", on);
    const { k } = transform.current;
    // Only a pinch or wheel that stops near the fit snaps; a button press never does.
    if (!on && byUser && k !== 1 && Math.abs(k - 1) < SNAP) animateTo(zoomIdentity);
  });

  // The hover label sits over its bubble wherever the zoom has put it (CSSOM: no inline style in HTML).
  const placeTip = useEffectEvent(() => {
    if (!hovered || !tip.current) return;
    const [x, y] = transform.current.apply([hovered.x ?? 0, (hovered.y ?? 0) - hovered.r]);
    tip.current.style.left = `${x}%`;
    tip.current.style.top = `${y}%`;
  });
  useLayoutEffect(() => placeTip(), [hovered]);

  // Each group's share chip follows its wallets through zoom and pan, at its own size (HTML over the map).
  const labels = useMemo(() => groupLabels(links, placed, series), [links, placed, series]);
  const placeChips = useEffectEvent(() => {
    for (const chip of chips.current?.children ?? []) {
      const element = chip as HTMLElement;
      const [x, y] = transform.current.apply([Number(element.dataset.x), Number(element.dataset.y)]);
      element.style.left = `${x}%`;
      element.style.top = `${y}%`;
    }
  });
  useLayoutEffect(() => placeChips(), [labels]);

  // Each wallet's share inside its bubble, where it fits legibly at the current zoom (HTML, so it
  // stays 12px whatever the zoom; the tip covers the rest on a pointer).
  const placeShares = useEffectEvent(() => {
    const width = svg.current?.clientWidth ?? 0;
    const { k } = transform.current;
    for (const share of shares.current?.children ?? []) {
      const element = share as HTMLElement;
      const r = Number(element.dataset.r);
      const need = (element.textContent?.length ?? 0) > 4 ? 48 : 44;
      const fits = width > 0 && (2 * r * k * width) / SIZE >= need;
      element.hidden = !fits;
      if (!fits) continue;
      const [x, y] = transform.current.apply([Number(element.dataset.x), Number(element.dataset.y)]);
      element.style.left = `${x}%`;
      element.style.top = `${y}%`;
    }
  });
  useLayoutEffect(() => placeShares(), [placed]);
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const observer = new ResizeObserver(() => placeShares());
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Zoom and pan as one transform on the scene, written straight to the DOM: no render per frame.
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const behavior = mapZoom({
      zoomed: () => transform.current.k > PANS,
      onGesture,
      onZoom: (next) => {
        transform.current = next;
        scene.current?.setAttribute("transform", next.toString());
        element.toggleAttribute("data-zoomed", next.k > PANS);
        element.toggleAttribute("data-off-fit", Math.abs(next.k - 1) > 0.02);
        placeTip();
        placeChips();
        placeShares();
      },
    });
    zoomer.current = behavior;
    const selection = select(element).call(behavior);
    return () => {
      selection.on(".zoom", null);
    };
  }, []);

  // The buttons, Fit and double-click glide like a pinch does (instant with reduced motion).
  function animateTo(next: ZoomTransform | number) {
    const behavior = zoomer.current;
    if (!svg.current || !behavior) return;
    const selection = select(svg.current);
    if (reducedMotion()) {
      if (typeof next === "number") selection.call(behavior.scaleTo, next);
      else selection.call(behavior.transform, next);
      target.current = null;
      return;
    }
    const goal = typeof next === "number" ? next : next.k;
    target.current = goal;
    const glide = selection.transition().duration(T3).ease(easeOut);
    // A newer press interrupts this glide and owns the target from then on.
    glide.on("end interrupt", () => { if (target.current === goal) target.current = null; });
    if (typeof next === "number") glide.call(behavior.scaleTo, next);
    else glide.call(behavior.transform, next);
  }
  const zoomBy = (factor: number) =>
    animateTo(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (target.current ?? transform.current.k) * factor)));
  const fit = () => animateTo(zoomIdentity);
  const hoveredHolder = hover === null ? undefined : holders.get(hover);
  const dimmed = (cluster: number | null, address: string) =>
    (selectedCluster !== null && cluster !== selectedCluster) || (selectedWallet !== null && address !== selectedWallet);

  return <div className={styles.well}>
    <svg ref={svg} className={styles.map} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={linkedHeadline(links)}
      onPointerLeave={() => { setHover(null); setBusy("hover", false); }}
      onClick={(event) => { if (event.target === event.currentTarget) onSelect(null); }}
      onDoubleClick={() => fit()}>
      <defs>
        {["1", "2", "3", "4", "rest", "none"].map((name) => <marker key={name} id={`${markers}-${name}`} viewBox="0 0 6 6" refX="5" refY="3"
          markerWidth="2.4" markerHeight="2.4" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path d="M0 0L6 3L0 6z" className={styles.arrow} data-series={name} />
        </marker>)}
        {/* Each wallet is a marble: a soft key light up and to the left, the hue at the body, a
            deep core shade and a faint rim where the well's light bounces back. */}
        <radialGradient id={`${markers}-shade`} cx="38%" cy="32%" r="72%" fx="30%" fy="24%">
          {MARBLE_STOPS.map(([offset, tone]) => <stop key={tone} offset={offset} className={styles.stop} data-tone={tone} />)}
        </radialGradient>
        <radialGradient id={`${markers}-glint`}>
          <stop offset="0%" className={styles.stop} data-tone="glint" />
          <stop offset="100%" className={styles.stop} data-tone="glint-clear" />
        </radialGradient>
        <radialGradient id={`${markers}-shadow`}>
          <stop offset="0%" className={styles.stop} data-tone="shadow" />
          <stop offset="100%" className={styles.stop} data-tone="clear" />
        </radialGradient>
      </defs>
      <g ref={scene}>
        {/* Contact shadows first, so they show only in the gaps: the marbles rest on the well. */}
        <g className={styles.shadows} aria-hidden="true">
          {placed.nodes.map((node) => <ellipse key={node.address} cx={(node.x ?? 0) + node.r * 0.12} cy={(node.y ?? 0) + node.r * 0.78}
            rx={node.r * 0.92} ry={node.r * 0.36} fill={`url(#${markers}-shadow)`} data-dim={dimmed(node.cluster, node.address) ? "" : undefined} />)}
        </g>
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
          data-dev={node.address === dev ? "" : undefined}
          data-new={fresh.members.has(node.address) ? "" : undefined}
          onPointerEnter={() => { setHover(node.address); setBusy("hover", true); }}
          onPointerLeave={() => { setHover(null); setBusy("hover", false); }}
          onClick={() => onSelect(node.cluster === null
            ? { kind: "wallet", address: node.address }
            : { kind: "cluster", anchor: node.address, tab: "wallets" })} />)}
        {/* The light over each flat hue: highlight, body, core shade and rim. */}
        <g className={styles.glints} aria-hidden="true">
          {placed.nodes.map((node) => <circle key={node.address} cx={node.x} cy={node.y} r={node.r} fill={`url(#${markers}-shade)`}
            data-dim={dimmed(node.cluster, node.address) ? "" : undefined} />)}
        </g>
        {/* Glass on the coloured marbles only: a window reflection up and to the left. The grey
            wallets stay matte, so the groups catch the eye first. */}
        <g className={styles.glints} aria-hidden="true">
          {placed.nodes.filter((node) => node.cluster !== null).map((node) => {
            const x = (node.x ?? 0) - node.r * 0.34;
            const y = (node.y ?? 0) - node.r * 0.44;
            return <ellipse key={node.address} cx={x} cy={y} rx={node.r * 0.4} ry={node.r * 0.22} transform={`rotate(-32 ${x} ${y})`}
              fill={`url(#${markers}-glint)`} data-dim={dimmed(node.cluster, node.address) ? "" : undefined} />;
          })}
        </g>
      </g>
    </svg>
    {hoveredHolder ? <div ref={tip} className={styles.tip} aria-hidden="true"
      data-series={hoveredHolder.cluster === null ? "none" : series.get(hoveredHolder.cluster) ?? "rest"}>
      <span className={styles.tipRank}>#{rank.get(hoveredHolder.address)}</span>
      {names.get(hoveredHolder.address) ?? <span className={styles.mono}>{shortAddress(hoveredHolder.address)}</span>}
      {hoveredHolder.address === dev ? <span className={styles.badge}>DEV</span> : null}
      <b>{bpsPercent(hoveredHolder.shareBps)}</b>
    </div> : null}
    <div ref={chips} className={styles.chips} aria-hidden="true">
      {labels.map((label) => <div key={label.anchor} className={styles.chip} data-series={label.series} data-x={label.x} data-y={label.y}
        data-below={label.below ? "" : undefined}
        data-dim={selectedWallet !== null || (selectedCluster !== null && selectedCluster !== label.cluster) ? "" : undefined}>{label.share}</div>)}
    </div>
    <div ref={shares} className={styles.bubbleShares} aria-hidden="true">
      {placed.nodes.map((node) => <span key={node.address} className={styles.bubbleShare} hidden
        data-x={node.x} data-y={node.y} data-r={node.r}
        data-dim={dimmed(node.cluster, node.address) ? "" : undefined}>{bpsPercent(holders.get(node.address)!.shareBps)}</span>)}
    </div>
    {/* Fit comes first, so appearing once zoomed it does not move Zoom in and out. */}
    <div className={styles.zoom}>
      <IconButton className={styles.fit} aria-label="Fit the map" onClick={fit}><ReplayIcon /></IconButton>
      <IconButton aria-label="Zoom in" onClick={() => zoomBy(1.6)}><PlusIcon /></IconButton>
      <IconButton aria-label="Zoom out" onClick={() => zoomBy(1 / 1.6)}><MinusIcon /></IconButton>
    </div>
  </div>;
}

// ---------------------------------------------------------------------------------------------

/**
 * The verb between two wallets. A transfer, buy or first funding names what moved in the coin that
 * moved (this coin, SUI, a stable, another Blast coin) once its symbol and decimals are known.
 */
function linkWords(link: HolderLink, units: LinkedUnits, links: CoinLinks): ReactNode {
  const coin = link.coinType === links.coin ? units : links.coins.get(link.coinType) ?? null;
  const amount = link.kind === "gas" || coin?.decimals == null ? null : atomsValue(link.amount, coin.decimals);
  const ticker = coin?.symbol ? <span className="ticker">${coin.symbol}</span> : null;
  const priced = amount !== null && amount > 0 && ticker ? <>{shortQty(amount)}&nbsp;{ticker}</> : null;
  return LINK_WORDS[link.kind](priced ?? ticker, priced);
}

/** Each kind's verb, with what moved when it is known. */
const LINK_WORDS: Record<HolderLink["kind"], (coins: ReactNode, priced: ReactNode) => ReactNode> = {
  gas: () => "paid gas for",
  // Gas reads only as an amount: "paid $SUI of gas" says nothing.
  sponsored: (_coins, priced) => priced ? <>paid {priced} of gas for</> : "paid gas for",
  funded: (coins) => coins ? <>first sent {coins} to</> : "first funded",
  sent_for: (coins) => coins ? <>bought or claimed {coins} for</> : "bought or claimed for",
  transfer: (coins) => coins ? <>sent {coins} to</> : "sent coins to",
  asset_transfer: (coins) => coins ? <>sent {coins} to</> : "sent coins to",
};

/**
 * Where to check a link: the day it happened when the engine has the time, and the transaction when it
 * has the digest, else the checkpoint (a plain transfer has no digest yet), so every row can be checked.
 */
function Proof({ link }: Readonly<{ link: HolderLink }>) {
  const { last, first } = link;
  const url = useExplorerUrl("tx", last.digest);
  const days = last.timestampMs === null ? null
    : link.count > 1 && first.timestampMs !== null && localDay(first.timestampMs) !== localDay(last.timestampMs)
      ? `${localDay(first.timestampMs)} – ${localDay(last.timestampMs)}` : localDay(last.timestampMs);
  return <span className={styles.proof}>
    {days ? <span>{days}</span> : null}
    {url ? <a href={url} target="_blank" rel="noreferrer">View transaction</a> : <span>Checkpoint {last.checkpoint.toLocaleString("en-US")}</span>}
  </span>;
}

/** A wallet by its SuiNS name or short address, opening its Blast wallet page (as the Holders list does). */
function WalletName({ address, names, dev, copy = false }: Readonly<{
  address: string; names: ReadonlyMap<string, string>; dev: string | null; copy?: boolean;
}>) {
  const name = names.get(address);
  const label = name ?? shortAddress(address);
  return <span className={styles.wallet}>
    <Link className={styles.address} data-name={name ? "" : undefined} href={walletPagePath(address)} title={address}>{label}</Link>
    {address === dev ? <span className={styles.badge}>DEV</span> : null}
    {copy ? <CopyButton className={styles.copy} label={`Copy wallet address for ${label}`} title="Copy wallet address"
      onCopy={async () => { await navigator.clipboard.writeText(address); return true; }} /> : null}
  </span>;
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
          <BoardAction surface="plain" className={styles.row} data-anchor={anchor} onClick={() => onOpen(cluster)}
            aria-label={`${countWords(cluster.members.length, "wallet", "wallets")}, holds ${bpsPercent(cluster.shareBps)}, sold ${soldText(cluster.soldBps)}`}>
            <span className={styles.swatch} data-series={series.get(cluster.id) ?? "rest"} aria-hidden="true" />
            <span className={styles.rowName}>{countWords(cluster.members.length, "wallet", "wallets")}</span>
            <span className={styles.figure} data-new={fresh.held.has(anchor) ? "" : undefined}>{bpsPercent(cluster.shareBps)}</span>
            <span className={styles.figure} data-new={fresh.sold.has(anchor) ? "" : undefined}>{soldText(cluster.soldBps)}</span>
          </BoardAction>
        </li>;
      })}
    </ol>
  </div>;
}

function ClusterDetail({ links, cluster, series, units, names, dev, tab, link, fresh, focusBack, onTab, onBack }: Readonly<{
  links: CoinLinks; cluster: HolderCluster; series: ReadonlyMap<number, string>; units: LinkedUnits;
  names: ReadonlyMap<string, string>; dev: string | null;
  tab: DetailTab; link: string | undefined; fresh: Fresh; focusBack: boolean; onTab: (tab: DetailTab) => void; onBack: () => void;
}>) {
  const holders = new Map(links.holders.map((holder) => [holder.address, holder]));
  const members = cluster.members.map((address) => holders.get(address)!);
  const inGroup = new Set(cluster.members);
  const evidence = links.links.filter((each) => inGroup.has(each.from) || inGroup.has(each.to));
  const bought = units.decimals === null ? null : atomsValue(cluster.boughtMeme, units.decimals);
  const anchor = cluster.members[0]!;
  return <div className={styles.detail}>
    <BackButton label="All groups" focus={focusBack} onBack={onBack} />
    <div className={styles.detailHead}>
      <span className={styles.swatch} data-series={series.get(cluster.id) ?? "rest"} aria-hidden="true" />
      <span className={styles.rowName}>{countWords(cluster.members.length, "wallet", "wallets")}, possibly one owner</span>
    </div>
    <dl className={styles.facts}>
      <div><dt>Holds</dt><dd data-new={fresh.held.has(anchor) ? "" : undefined}>{bpsPercent(cluster.shareBps)}</dd></div>
      <div><dt>Bought</dt><dd>{bought !== null && bought > 0 ? <>{shortQty(bought)}&nbsp;<span className="ticker">${units.symbol}</span></> : "\u2014"}</dd></div>
      <div><dt>Sold</dt><dd data-new={fresh.sold.has(anchor) ? "" : undefined}>{soldFact(cluster.soldBps)}</dd></div>
    </dl>
    <SegTabs size="sm" aria-label="Group details" value={tab} onValueChange={onTab}
      items={[{ value: "wallets", label: "Wallets" }, { value: "proof", label: `Evidence · ${evidence.length}` }]} />
    {tab === "wallets"
      ? <ul className={styles.members} aria-label="Wallets">
        {members.map((holder) => <li key={holder.address}>
          <WalletName address={holder.address} names={names} dev={dev} copy />
          <span className={styles.badgeSlot}>{holder.bundled ? <span className={styles.badge}>Bundled</span> : null}</span>
          <span className={styles.share}>{bpsPercent(holder.shareBps)}</span>
        </li>)}
      </ul>
      : <ul className={styles.evidence} aria-label="Why they are possibly linked">
        {evidence.map((each) => {
          const key = linkKey(each);
          return <li key={key} data-on={key === link ? "" : undefined}>
            <span><WalletName address={each.from} names={names} dev={dev} /> {linkWords(each, units, links)} <WalletName address={each.to} names={names} dev={dev} />{each.count > 1 ? <span className={styles.count}> · {countWords(each.count, "time", "times")}</span> : null}</span>
            <Proof link={each} />
          </li>;
        })}
      </ul>}
  </div>;
}

/** Back to the group list; it takes focus when a detail opens, so the keyboard stays in place. */
function BackButton({ label, focus, onBack }: Readonly<{
  label: string;
  /** The keyboard opened the detail (from a group row): focus follows it here. A click on the map leaves focus be. */
  focus: boolean;
  onBack: () => void;
}>) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus({ preventScroll: true });
  }, [focus]);
  return <BoardAction surface="plain" ref={ref} className={styles.back} onClick={onBack}><PreviousIcon aria-hidden="true" />{label}</BoardAction>;
}

/**
 * One unlinked wallet: who it is, how much it holds (the hero), that nothing links it, then its
 * wallet page for PnL, positions and trades. The name is plain here: Open wallet is the one way on.
 */
function WalletDetail({ holder, rank, top, units, names, dev, grouped, focusBack, onBack }: Readonly<{
  holder: LinkedHolder; rank: number; top: number; units: LinkedUnits; names: ReadonlyMap<string, string>; dev: string | null;
  /** Other groups are listed, so Back returns to them. */
  grouped: boolean;
  focusBack: boolean;
  onBack: () => void;
}>) {
  const name = names.get(holder.address);
  const label = name ?? shortAddress(holder.address);
  const explorer = useWalletExplorer(holder.address);
  const amount = units.decimals === null ? null : atomsValue(holder.balance, units.decimals);
  return <div className={styles.detail}>
    <BackButton label={grouped ? "All groups" : "Back"} focus={focusBack} onBack={onBack} />
    <div className={styles.walletHead}>
      <span className={styles.rank}>#{rank}</span>
      <span className={styles.walletTitle} data-name={name ? "" : undefined} title={holder.address}>{label}</span>
      {holder.address === dev ? <span className={styles.badge}>DEV</span> : null}
      {holder.bundled ? <span className={styles.badge}>Bundled</span> : null}
      <span className={styles.walletTools}>
        <CopyButton label={`Copy wallet address for ${label}`} title="Copy wallet address"
          onCopy={async () => { await navigator.clipboard.writeText(holder.address); return true; }} />
        {explorer ? <IconButtonLink href={explorer.url} target="_blank" rel="noreferrer" aria-label={explorer.label} title={explorer.label}>
          <ExternalIcon />
        </IconButtonLink> : null}
      </span>
    </div>
    <div className={styles.hero}>
      <p className={styles.heroFigure}>{bpsPercent(holder.shareBps)} <span className={styles.heroUnit}>of supply</span></p>
      {amount !== null && amount > 0 && units.symbol ? <p className={styles.heroSub}>{shortQty(amount)}&nbsp;<span className="ticker">${units.symbol}</span></p> : null}
    </div>
    <p className={styles.status}><LinkIcon aria-hidden="true" />Not linked to another top-{top} holder</p>
    <KitButtonLink className={styles.open} href={walletPagePath(holder.address)} size="md" variant="line">Open wallet</KitButtonLink>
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
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const age = seconds < 60 ? `${seconds}s` : minutes < 60 ? `${minutes}m` : hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
  return <span className={styles.updated}>Updated {age} ago</span>;
}

type View = Readonly<{ shown: CoinLinks; fresh: Fresh; placed: Placed }>;

const positionsOf = (placed: Placed): Positions =>
  new Map(placed.nodes.map((node) => [node.address, { x: node.x ?? 0, y: node.y ?? 0, group: node.group }]));

/**
 * Each answer laid out once, from where the last one left every wallet. A refresh that lands while
 * the pointer rests on the map waits until it leaves, so nothing moves under the cursor.
 */
function useLinkedView(links: CoinLinks): Readonly<{ view: View; onBusy: (busy: boolean) => void }> {
  const [view, setView] = useState<View>(() => ({ shown: links, fresh: NOTHING_FRESH, placed: layout(links, new Map()) }));
  const latest = useRef(view);
  // Refreshes wait while the pointer rests on the map or holds it; the latest one shows once it lets go.
  const [busy, setBusy] = useState(false);
  const show = useEffectEvent((next: CoinLinks) => {
    const before = latest.current;
    if (before.shown === next) return;
    const after: View = { shown: next, fresh: freshBetween(before.shown, next), placed: layout(next, positionsOf(before.placed)) };
    latest.current = after;
    setView(after);
  });
  useEffect(() => {
    if (!busy) show(links);
  }, [links, busy]);
  // A refresh's news plays once; cleared after, so a remount does not replay it.
  const { fresh } = view;
  useEffect(() => {
    if (fresh === NOTHING_FRESH) return;
    const timer = setTimeout(() => {
      if (latest.current.fresh !== fresh) return;
      latest.current = { ...latest.current, fresh: NOTHING_FRESH };
      setView(latest.current);
    }, 1_500);
    return () => clearTimeout(timer);
  }, [fresh]);
  return { view, onBusy: setBusy };
}

/** First read: the largest group's share in its band colour, then the total, then the read's age. */
function Headline({ links, updatedAt }: Readonly<{ links: CoinLinks; updatedAt: number | null }>) {
  const top = largestCluster(links);
  return <div className={styles.head}>
    {top
      ? <p className={styles.headline}>Possibly one owner holds <b data-state={linkedState(links)}>{bpsPercent(top.shareBps)}</b> of supply</p>
      : <p className={styles.headline}>{linkedHeadline(links)}</p>}
    {top ? <p className={styles.subline}>{[
      links.clusters.length > 1 ? `${links.clusters.length} groups hold ${bpsPercent(links.linkedShareBps)} in all` : null,
      unlinkedLine(links),
    ].filter(Boolean).join(" · ")}</p> : null}
    {updatedAt !== null ? <Updated at={updatedAt} /> : null}
  </div>;
}

/** Third read: the group list, or the open group or wallet. */
function SidePanel({ links, series, units, names, dev, fresh, selection, openCluster, openWallet, returnTo, focusBack, onSelect, onBack }: Readonly<{
  links: CoinLinks; series: ReadonlyMap<number, string>; units: LinkedUnits; names: ReadonlyMap<string, string>; dev: string | null;
  fresh: Fresh; selection: LinkedSelection;
  openCluster: HolderCluster | null; openWallet: LinkedHolder | null; returnTo: string | null;
  /** The keyboard opened the detail: its Back takes focus. */
  focusBack: boolean;
  onSelect: (selection: LinkedSelection) => void; onBack: () => void;
}>) {
  if (openCluster && selection?.kind === "cluster") {
    return <ClusterDetail links={links} cluster={openCluster} series={series} units={units} names={names} dev={dev} fresh={fresh} focusBack={focusBack}
      tab={selection.tab} link={selection.link} onBack={onBack}
      onTab={(tab) => onSelect({ ...selection, tab, link: undefined })} />;
  }
  if (openWallet) {
    return <WalletDetail holder={openWallet} rank={links.holders.indexOf(openWallet) + 1} top={links.holders.length} units={units}
      names={names} dev={dev} grouped={links.clusters.length > 0} focusBack={focusBack} onBack={onBack} />;
  }
  if (links.clusters.length === 0) {
    return <EmptyState icon={<MapIcon />} title="Select a bubble to see the wallet">{NOTE(links)}</EmptyState>;
  }
  return <ClusterRows links={links} series={series} fresh={fresh} returnTo={returnTo}
    onOpen={(cluster) => onSelect({ kind: "cluster", anchor: cluster.members[0]!, tab: "wallets" })} />;
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();
const NOTE = (links: CoinLinks) =>
  `Possibly one owner, not proof: coins sent between wallets, buys for another wallet and paid gas, among the top ${links.holders.length} holders.`;

/** The whole view: headline, map and groups. */
export function LinkedHolders({ links, units, updatedAt = null, names = NO_NAMES, dev = null }: Readonly<{
  links: CoinLinks; units: LinkedUnits; updatedAt?: number | null;
  /** SuiNS names the screen resolved for linked wallets and the dev; others show a short address. */
  names?: ReadonlyMap<string, string>;
  /** The coin's creator, ringed on the map and tagged DEV. */
  dev?: string | null;
}>) {
  const { view: { shown, fresh, placed }, onBusy } = useLinkedView(links);
  const series = useMemo(() => seriesByCluster(shown), [shown]);
  // Cluster ids are per answer, so an open group is held by one of its wallets and found again in each refresh.
  const [selection, setSelection] = useState<LinkedSelection>(null);
  const anchor = selection?.kind === "cluster" ? selection.anchor : null;
  const address = selection?.kind === "wallet" ? selection.address : null;
  const openCluster = anchor === null ? null : shown.clusters.find((cluster) => cluster.members.includes(anchor)) ?? null;
  // A wallet that a refresh shrank to dust has no bubble any more: its detail closes with it.
  const openWallet = address === null || !placed.nodes.some((node) => node.address === address) ? null
    : shown.holders.find((holder) => holder.address === address) ?? null;
  const side = useRef<HTMLDivElement>(null);
  const mapColumn = useRef<HTMLDivElement>(null);
  // Focus follows a detail the keyboard opened (from a group row); a click on the map leaves it be.
  const [focusBack, setFocusBack] = useState(false);
  const choose = (next: LinkedSelection) => {
    // Drawn at once (React's way to scroll to what a change renders), so the detail can scroll into view.
    flushSync(() => {
      setFocusBack(side.current?.contains(document.activeElement) ?? false);
      setSelection(next);
    });
    if (next === null) return;
    // Only where the side sits under the map (phones); beside it, the page stays put.
    const below = (side.current?.getBoundingClientRect().top ?? 0) >= (mapColumn.current?.getBoundingClientRect().bottom ?? Infinity) - 1;
    if (below) side.current?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  };
  const empty = openCluster === null && openWallet === null && shown.clusters.length === 0;
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const back = () => {
    setReturnTo(anchor);
    setSelection(null);
  };

  return <div className={styles.frame}><div className={styles.view}>
    <Headline links={shown} updatedAt={updatedAt} />
    <div ref={mapColumn} className={styles.mapColumn}>
      <BubbleMap links={shown} placed={placed} series={series} names={names} dev={dev} fresh={fresh} onBusy={onBusy}
        selectedCluster={openCluster?.id ?? null} selectedWallet={openWallet?.address ?? null} onSelect={choose} />
      {placed.dust > 0 ? <p className={styles.dust}>+{countWords(placed.dust, "wallet", "wallets")} under 0.01% not drawn</p> : null}
    </div>
    <div ref={side} className={styles.side} data-empty={empty ? "" : undefined}>
      <SidePanel links={shown} series={series} units={units} names={names} dev={dev} fresh={fresh} selection={selection} openCluster={openCluster}
        openWallet={openWallet} returnTo={returnTo} focusBack={focusBack} onSelect={choose} onBack={back} />
      {empty ? null : <p className={styles.note}>{NOTE(shown)}</p>}
    </div>
  </div></div>;
}
