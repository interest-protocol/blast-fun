"use client";

import { forceCollide, forceLink, forceSimulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { hierarchy, pack } from "d3-hierarchy";
import { select } from "d3-selection";
import "d3-transition";
import { zoom as d3Zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import Link from "next/link";
import { flushSync } from "react-dom";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import type { CoinLinks, HolderCluster, HolderLink, LinkedHolder, LinkInflow, LinkLeg, LinkProof, MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";
import { atomsValue, countWords, localDay, shortAddress, shortQty } from "@blast/core/web/format.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { IconButton, IconButtonLink } from "#web/components/blast-ui/kit/IconButton.tsx";
import { ExternalIcon, LinkIcon, MapIcon, MinusIcon, PlusIcon, PreviousIcon, ReplayIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { TagButton } from "#web/components/blast-ui/kit/Tag.tsx";
import { T3 } from "#web/components/blast-ui/motion-tokens.ts";
import { useExplorerUrl, useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import {
  countLabel, evidenceNote, hasTies, historyLine, largestCluster, linkedHeadline, linkedState, mediumKey, possibleLine, reading, RELATION_LABELS,
  serviceStatus, soldFact, soldText, sortedMedium, unlinkedLine, unlinkedStatus, type LinkedUnits,
} from "./linked-holders.ts";
import { SERVICE_LABELS } from "./service-wallets.ts";
import { FROM_SNIPER } from "./wallet-tags.ts";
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
type GroupLabel = Readonly<{ anchor: string; cluster: number; share: string; x: number; y: number; below: boolean }>;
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
    return [{ anchor: cluster.members[0]!, cluster: cluster.id, share: bpsPercent(cluster.shareBps), x, y, below }];
  });
}

// ---------------------------------------------------------------------------------------------

type DetailTab = "wallets" | "proof";
/** What the reader has open: a group (optionally at one link's proof), a weaker tie (by `mediumKey`) or one wallet outside groups. */
export type LinkedSelection =
  | Readonly<{ kind: "cluster"; anchor: string; tab: DetailTab; link?: string }>
  | Readonly<{ kind: "medium"; key: string }>
  | Readonly<{ kind: "wallet"; address: string }>
  | null;
/** The side list's two lists when weaker ties exist. */
type ListTab = "groups" | "weaker";

/** Changes the last refresh brought, so only they animate. */
type Fresh = Readonly<{ links: ReadonlySet<string>; members: ReadonlySet<string>; sold: ReadonlySet<string>; held: ReadonlySet<string> }>;
const NOTHING_FRESH: Fresh = { links: new Set(), members: new Set(), sold: new Set(), held: new Set() };

function freshBetween(before: CoinLinks | null, after: CoinLinks): Fresh {
  if (!before) return NOTHING_FRESH;
  const oldLinks = new Set(before.links.map(linkKey));
  // A capped answer can list a link the last one left out: entering the list is not news.
  const capped = before.linksOmitted > 0 || after.linksOmitted > 0;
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
    links: new Set(capped ? [] : after.links.map(linkKey).filter((key) => !oldLinks.has(key))),
    members: new Set(after.holders.filter((holder) => holder.cluster !== null && !oldMembers.has(holder.address)).map((holder) => holder.address)),
    sold,
    held,
  };
}

/** Zoom limits: out to half the fit (the scene centres itself), in to six times. */
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 6;
/** Zoomed in enough that one finger pans the map instead of scrolling the page. */
export const PANS = 1.05;
/** A gesture ending this close to the fit snaps back to it, so the page scrolls over the map again. */
const SNAP = 0.08;
/** The strong ease-out (`--ease-std`) as a function, for the zoom buttons' transition. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Zoom and pan for the map. The wheel zooms only with Ctrl or Cmd (a trackpad pinch sends Ctrl), so
 * the page still scrolls over it; one finger pans only once zoomed in, so a phone sheet still scrolls.
 */
export function mapZoom({ zoomed, onGesture, onZoom }: Readonly<{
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

export function WalletLighting({ markers }: Readonly<{ markers: string }>) {
  return <>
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
  </>;
}

function BubbleMap({ links, placed, series, names, dev, selectedCluster, selectedWallet, selectedMembers, fresh, onSelect, onBusy }: Readonly<{
  links: CoinLinks; placed: Placed; series: ReadonlyMap<number, string>;
  names: ReadonlyMap<string, string>; dev: string | null;
  selectedCluster: number | null; selectedWallet: string | null;
  /** An open weaker tie's wallets: they stay lit, the rest dim. */
  selectedMembers: ReadonlySet<string> | null;
  fresh: Fresh;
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
      const named = element.firstElementChild as HTMLElement | null;
      const room = width > 0 ? (2 * r * k * width) / SIZE : 0;
      // A service's name shows where it fits; the share alone where only that does.
      if (named) named.hidden = room < Number(element.dataset.need);
      const figure = element.lastChild?.textContent ?? "";
      const fits = room > 0 && room >= (figure.length > 4 ? 48 : 44);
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
    (selectedCluster !== null && cluster !== selectedCluster) || (selectedWallet !== null && address !== selectedWallet)
    || (selectedMembers !== null && !selectedMembers.has(address));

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
        <WalletLighting markers={markers} />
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
          data-service={holders.get(node.address)!.service ? "" : undefined}
          data-new={fresh.members.has(node.address) ? "" : undefined}
          onPointerEnter={() => { setHover(node.address); setBusy("hover", true); }}
          onPointerLeave={() => { setHover(null); setBusy("hover", false); }}
          onClick={() => onSelect(node.cluster === null
            ? { kind: "wallet", address: node.address }
            : { kind: "cluster", anchor: node.address, tab: "wallets" })} />)}
        {/* The light over each flat hue: highlight, body, core shade and rim. */}
        <g className={styles.glints} aria-hidden="true">
          {/* Services stay flat: a known exchange or router is not a wallet the groups weigh. */}
          {placed.nodes.filter((node) => !holders.get(node.address)!.service).map((node) => <circle key={node.address} cx={node.x} cy={node.y} r={node.r} fill={`url(#${markers}-shade)`}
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
    {hoveredHolder ? <div ref={tip} className={styles.tip} aria-hidden="true">
      <span className={styles.tipRank}>#{rank.get(hoveredHolder.address)}</span>
      {hoveredHolder.service?.name ?? names.get(hoveredHolder.address) ?? <span className={styles.mono}>{shortAddress(hoveredHolder.address)}</span>}
      {hoveredHolder.service ? <span className={styles.badge}>{SERVICE_LABELS[hoveredHolder.service.kind]}</span> : null}
      {hoveredHolder.address === dev ? <span className={styles.badge}>DEV</span> : null}
      <b>{bpsPercent(hoveredHolder.shareBps)}</b>
    </div> : null}
    <div ref={chips} className={styles.chips} aria-hidden="true">
      {labels.map((label) => <div key={label.anchor} className={styles.chip} data-x={label.x} data-y={label.y}
        data-below={label.below ? "" : undefined}
        data-dim={selectedWallet !== null || selectedMembers !== null || (selectedCluster !== null && selectedCluster !== label.cluster) ? "" : undefined}>{label.share}</div>)}
    </div>
    <div ref={shares} className={styles.bubbleShares} aria-hidden="true">
      {placed.nodes.map((node) => {
        const holder = holders.get(node.address)!;
        // A service names itself above its share, so a hollow disc never reads as a hole.
        const name = holder.service ? (holder.service.name.length > 10 ? `${holder.service.name.slice(0, 9)}\u2026` : holder.service.name) : null;
        return <span key={node.address} className={styles.bubbleShare} hidden
          data-x={node.x} data-y={node.y} data-r={node.r} data-need={name ? Math.max(48, name.length * 7 + 12) : undefined}
          data-dim={dimmed(node.cluster, node.address) ? "" : undefined}>
          {name ? <span className={styles.bubbleName}>{name}</span> : null}{bpsPercent(holder.shareBps)}
        </span>;
      })}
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
  const { ticker, priced } = coinWords(link.kind === "gas" ? 0n : link.amount, link.coinType, units, links);
  return LINK_WORDS[link.kind](priced ?? ticker, priced);
}

/** What moved, in that coin: "2,000 $USDC" when its decimals are known, the ticker alone when not. */
function coinWords(amount: bigint, coinType: string, units: LinkedUnits, links: CoinLinks): Readonly<{ ticker: ReactNode; priced: ReactNode }> {
  const coin = coinType === links.coin ? units : links.coins.get(coinType) ?? null;
  const value = coin?.decimals == null ? null : atomsValue(amount, coin.decimals);
  const ticker = coin?.symbol ? <span className="ticker">${coin.symbol}</span> : null;
  return { ticker, priced: value !== null && value > 0 && ticker ? <>{smallQty(value)}&nbsp;{ticker}</> : null };
}

/** An amount that may be a fraction of one coin (gas in SUI): two significant digits under 1, never a bare 0. */
const smallQty = (value: number) => (value >= 1 ? shortQty(value) : value.toLocaleString("en-US", { maximumSignificantDigits: 2 }));

/** One evidence row: a link, or both directions of an asset swap between the same two wallets. */
type EvidenceRow = Readonly<{ key: string; links: readonly HolderLink[] }>;
const latest = (row: EvidenceRow) => Math.max(...row.links.map((link) => link.last.timestampMs ?? -1));

/** Newest first; an asset transfer counts as Strong only both ways, so its two directions read as one row. */
function evidenceRows(links: readonly HolderLink[]): EvidenceRow[] {
  const rows = new Map<string, HolderLink[]>();
  for (const link of links) {
    const key = link.kind === "asset_transfer" ? `asset:${[link.from, link.to].sort().join(":")}` : linkKey(link);
    rows.set(key, [...(rows.get(key) ?? []), link]);
  }
  return [...rows].map(([key, group]) => ({ key, links: group })).sort((a, b) => latest(b) - latest(a));
}

/** Several coins between two wallets: "and B sent each other X + Y", or one way when only that way is listed. */
function SwapWords({ both, moved, to }: Readonly<{ both: boolean; moved: readonly { key: string; text: ReactNode }[]; to: ReactNode }>) {
  const coins = moved.length > 0 ? moved.map((each, index) => <span key={each.key}>{index > 0 ? " + " : null}{each.text}</span>) : "coins";
  return both ? <> and {to} sent each other {coins}</> : <> sent {coins} to {to}</>;
}

function EvidenceItem({ row, units, links, names, dev, on }: Readonly<{
  row: EvidenceRow; units: LinkedUnits; links: CoinLinks; names: ReadonlyMap<string, string>; dev: string | null; on: boolean;
}>) {
  const [link] = row.links as [HolderLink, ...HolderLink[]];
  const last = row.links.reduce((pick, each) => ((each.last.timestampMs ?? -1) > (pick.last.timestampMs ?? -1) ? each : pick), link);
  const first = row.links.reduce((pick, each) => ((each.first.timestampMs ?? Infinity) < (pick.first.timestampMs ?? Infinity) ? each : pick), link);
  const count = row.links.reduce((sum, each) => sum + each.count, 0);
  const both = row.links.some((each) => each.from !== link.from);
  const moved = row.links.length > 1 ? row.links.flatMap((each) => {
    const words = coinWords(each.amount, each.coinType, units, links);
    const text = words.priced ?? words.ticker;
    return text ? [{ key: `${each.from}:${each.coinType}`, text }] : [];
  }) : [];
  return <li data-on={on ? "" : undefined}>
    <span>
      <WalletName address={link.from} names={names} dev={dev} />
      {row.links.length > 1
        ? <SwapWords both={both} moved={moved} to={<WalletName address={link.to} names={names} dev={dev} />} />
        : <> {linkWords(link, units, links)} <WalletName address={link.to} names={names} dev={dev} /></>}
      {count > 1 && link.kind !== "funded" ? <span className={styles.count}> · {countWords(count, "time", "times")}</span> : null}
    </span>
    <Proof first={first.first} last={last.last} count={count} />
  </li>;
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
function Proof({ first, last, count }: Readonly<{ first: LinkProof; last: LinkProof; count: number }>) {
  const url = useExplorerUrl("tx", last.digest);
  const days = last.timestampMs === null ? null
    : count > 1 && first.timestampMs !== null && localDay(first.timestampMs) !== localDay(last.timestampMs)
      ? `${localDay(first.timestampMs)} – ${localDay(last.timestampMs)}` : localDay(last.timestampMs);
  return <span className={styles.proof}>
    {days ? <span>{days}</span> : null}
    {url ? <a href={url} target="_blank" rel="noreferrer">View transaction</a> : <span>Checkpoint {last.checkpoint.toLocaleString("en-US")}</span>}
  </span>;
}

/** A wallet by its SuiNS name or short address, opening its Blast wallet page (as the Holders list does). */
export function WalletName({ address, names, dev, copy = false }: Readonly<{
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

const HOLDERS_SHOWN = 8;

type RankedHolder = Readonly<{ holder: LinkedHolder; rank: number }>;

/** The drawn wallets, largest first, each with its rank among the top holders (as the wallet detail counts it). */
function rankedHolders(links: CoinLinks, placed: Placed): RankedHolder[] {
  const drawn = new Set(placed.nodes.map((node) => node.address));
  return links.holders.map((holder, index) => ({ holder, rank: index + 1 }))
    .filter(({ holder }) => drawn.has(holder.address))
    .sort((a, b) => (b.holder.balance > a.holder.balance ? 1 : b.holder.balance < a.holder.balance ? -1 : a.rank - b.rank));
}

/** "Show N more": shows the rest, then moves focus to the first row it revealed, so the keyboard is not dropped on the page. */
function useShowMore(list: RefObject<HTMLOListElement | null>, all: boolean, first: number, onAll: () => void) {
  const pressed = useRef(false);
  useEffect(() => {
    if (!all || !pressed.current) return;
    pressed.current = false;
    list.current?.querySelectorAll<HTMLElement>(":scope > li > *")[first]?.focus({ preventScroll: true });
  }, [all, first, list]);
  return () => {
    pressed.current = true;
    onAll();
  };
}

/** With nothing linked, the drawn wallets largest first: rank, who, Holds. Eight, then the rest on a press; each opens its wallet. */
function HolderRows({ ranked, all, onAll, names, dev, returnTo, onOpen }: Readonly<{
  /** The drawn wallets, largest first, with their rank among the top holders (`rankedHolders`). */
  ranked: readonly RankedHolder[];
  /** Every wallet shown (held above, so Back from a wallet keeps the list as it was). */
  all: boolean; onAll: () => void;
  names: ReadonlyMap<string, string>; dev: string | null;
  /** The wallet just closed: its row takes focus again. */
  returnTo: string | null;
  onOpen: (holder: LinkedHolder) => void;
}>) {
  const shown = all ? ranked : ranked.slice(0, HOLDERS_SHOWN);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (returnTo !== null) list.current?.querySelector<HTMLElement>(`[data-wallet="${CSS.escape(returnTo)}"]`)?.focus({ preventScroll: true });
  }, [returnTo]);
  const more = useShowMore(list, all, HOLDERS_SHOWN, onAll);
  return <div className={styles.rows}>
    <div className={styles.tieHead} aria-hidden="true"><span>Wallet</span><span>Holds</span></div>
    <ol ref={list} className={styles.clusters} aria-label="Top holders">
      {shown.map(({ holder, rank }) => {
        const name = holder.service?.name ?? names.get(holder.address);
        const label = name ?? shortAddress(holder.address);
        return <li key={holder.address}>
          <BoardAction surface="plain" className={styles.tieRow} data-wallet={holder.address} onClick={() => onOpen(holder)}
            aria-label={`Number ${rank}, ${label}${holder.service ? `, ${SERVICE_LABELS[holder.service.kind]}` : ""}${holder.address === dev ? ", dev" : ""}, holds ${bpsPercent(holder.shareBps)}`}>
            <span className={styles.holderName}>
              <span className={styles.rank}>#{rank}</span>
              <span className={styles.rowName} data-name={name ? "" : undefined} title={holder.address}>{label}</span>
              {holder.service ? <span className={styles.badge}>{SERVICE_LABELS[holder.service.kind]}</span> : null}
              {holder.address === dev ? <span className={styles.badge}>DEV</span> : null}
            </span>
            <span className={styles.figure}>{bpsPercent(holder.shareBps)}</span>
          </BoardAction>
        </li>;
      })}
    </ol>
    {ranked.length > shown.length ? <BoardAction surface="plain" className={styles.more} onClick={more}>Show {ranked.length - shown.length} more</BoardAction> : null}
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
  const evidence = evidenceRows(links.links.filter((each) => inGroup.has(each.from) || inGroup.has(each.to)));
  const note = evidenceNote(evidence.length, links.linksOmitted);
  const outside = links.inflows.filter((inflow) => inGroup.has(inflow.to));
  const funded = members.filter((holder) => holder.funder !== null && (!holder.funder.isHolder || holders.get(holder.funder.address)?.service));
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
      items={[{ value: "wallets", label: "Wallets" }, { value: "proof", label: countLabel("Evidence", evidence.length, links.linksOmitted) }]} />
    {tab === "wallets"
      ? <ul className={styles.members} aria-label="Wallets">
        {members.map((holder) => <li key={holder.address}>
          <WalletName address={holder.address} names={names} dev={dev} copy />
          <span className={styles.badgeSlot}>{holder.bundled ? <FromSniper /> : null}</span>
          <span className={styles.share}>{bpsPercent(holder.shareBps)}</span>
        </li>)}
      </ul>
      : <>
        {evidence.length > 0 ? <ul className={styles.evidence} aria-label="Why they are possibly linked">
          {evidence.map((row) => <EvidenceItem key={row.key} row={row} units={units} links={links} names={names} dev={dev}
            on={row.links.some((each) => linkKey(each) === link)} />)}
        </ul> : null}
        {note ? <p className={styles.note}>{note}</p> : null}
        {outside.length > 0 || funded.length > 0 ? <Inflows inflows={outside} units={units} links={links} names={names} dev={dev}>
          {funded.map((holder) => <li key={holder.address}><FunderLine holder={holder} units={units} links={links} names={names} dev={dev} member /></li>)}
        </Inflows> : null}
      </>}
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

/** This coin reaching wallets from outside the map: who sent it, how much, when. */
function Inflows({ inflows, units, links, names, dev, limit, children }: Readonly<{
  inflows: readonly LinkInflow[]; units: LinkedUnits; links: CoinLinks; names: ReadonlyMap<string, string>; dev: string | null;
  limit?: number;
  /** Rows before the transfers in (members' first funders). */
  children?: ReactNode;
}>) {
  const shown = limit === undefined ? inflows : inflows.slice(0, limit);
  return <section className={styles.part} aria-label="From outside">
    <h4 className={styles.partHead}>From outside{shown.length < inflows.length ? ` · ${shown.length} largest of ${inflows.length}${links.inflowsTruncated ? "+" : ""}` : null}</h4>
    <ul className={styles.evidence}>
      {children}
      {shown.map((inflow) => {
        const { priced, ticker } = coinWords(inflow.amount, links.coin, units, links);
        return <li key={`${inflow.from}:${inflow.to}`}>
          <span>
            {inflow.fromService ? <b className={styles.serviceName}>{inflow.fromService.name}</b> : <WalletName address={inflow.from} names={names} dev={dev} />}
            {" sent "}{priced ?? ticker ?? "coins"} to <WalletName address={inflow.to} names={names} dev={dev} />
            {inflow.count > 1 ? <span className={styles.count}> · {countWords(inflow.count, "time", "times")}</span> : null}
          </span>
          <Proof first={inflow.first} last={inflow.last} count={inflow.count} />
        </li>;
      })}
    </ul>
    {links.inflowsTruncated ? <p className={styles.note}>Not every transfer in is listed.</p> : null}
  </section>;
}

/** The sentence under a weaker tie's head: what ties them, around which wallet. */
function relationSentence(group: MediumGroup, names: ReadonlyMap<string, string>, dev: string | null, moved: ReactNode): ReactNode {
  const via = group.via === null ? null : <WalletName address={group.via} names={names} dev={dev} />;
  const others = group.members.filter((member) => member !== group.via);
  switch (group.relation) {
    case "same_funder": return <>Each first got SUI from {via} within 3 days.</>;
    case "received_from": return <>Each got coins from {via} within 3 days.</>;
    case "sent_to": return <>Each sent coins to {via} within 3 days.</>;
    case "pass_through": return <>Coins moved between them through {via}.</>;
    case "one_way_transfer": return <>{via} sent {moved ?? "coins"} to {others.length === 1 ? <WalletName address={others[0]!} names={names} dev={dev} /> : "the others"}. Nothing came back.</>;
    case "unvalued_transfer": return "One sent the other a coin with no set price.";
    case "busy_holder": return <>{via} has ties to {countWords(others.length, "holder", "holders")}, too many to read as one owner.</>;
  }
}

/** One transfer behind a weaker tie. */
function LegItem({ leg, units, links, names, dev }: Readonly<{
  leg: LinkLeg; units: LinkedUnits; links: CoinLinks; names: ReadonlyMap<string, string>; dev: string | null;
}>) {
  const { priced, ticker } = coinWords(leg.amount, leg.coinType, units, links);
  const at: LinkProof = { digest: leg.digest, checkpoint: leg.checkpoint, txSlot: leg.txSlot, timestampMs: leg.timestampMs };
  return <li>
    <span><WalletName address={leg.from} names={names} dev={dev} /> sent {priced ?? ticker ?? "coins"} to <WalletName address={leg.to} names={names} dev={dev} /></span>
    <Proof first={at} last={at} count={1} />
  </li>;
}

// A module constant: the React Compiler does not take bigint literals inside components.
const NO_AMOUNT = 0n;

/** Keys for a tie's transfers: two identical ones in a transaction get an occurrence count, so neither drops. */
function legKeys(legs: readonly LinkLeg[]): readonly { leg: LinkLeg; key: string }[] {
  const seen = new Map<string, number>();
  return legs.map((leg) => {
    const base = `${leg.checkpoint}:${leg.txSlot ?? leg.digest}:${leg.from}:${leg.to}:${leg.coinType}:${leg.amount}`;
    const nth = seen.get(base) ?? 0;
    seen.set(base, nth + 1);
    return { leg, key: nth === 0 ? base : `${base}#${nth}` };
  });
}

/** The tag on a wallet that got the coin from a sniper; a press or hover says what earned it. */
function FromSniper() {
  return <KitPopover>
    <KitPopoverTrigger render={<TagButton />} openOnHover>{FROM_SNIPER.name}</KitPopoverTrigger>
    <KitPopoverNote>{FROM_SNIPER.detail}</KitPopoverNote>
  </KitPopover>;
}

/** One wallet in a weaker tie: its name, a From sniper tag and its share. */
function TieMember({ member, holder, names, dev }: Readonly<{
  member: string; holder: LinkedHolder | undefined; names: ReadonlyMap<string, string>; dev: string | null;
}>) {
  const bundled = holder !== undefined && holder.bundled;
  const share = holder === undefined ? NO_AMOUNT : holder.shareBps;
  return <li>
    <WalletName address={member} names={names} dev={dev} copy />
    <span className={styles.badgeSlot}>{bundled ? <FromSniper /> : null}</span>
    <span className={styles.share}>{bpsPercent(share)}</span>
  </li>;
}

/** A weaker tie: what ties them (never one owner), its wallets and the transfers behind it. */
function MediumDetail({ links, group, units, names, dev, focusBack, onBack }: Readonly<{
  links: CoinLinks; group: MediumGroup; units: LinkedUnits; names: ReadonlyMap<string, string>; dev: string | null;
  focusBack: boolean; onBack: () => void;
}>) {
  const holders = new Map<string, LinkedHolder>();
  for (const holder of links.holders) holders.set(holder.address, holder);
  const moved = group.coinType === null ? null : coinWords(NO_AMOUNT, group.coinType, units, links).ticker;
  return <div className={styles.detail}>
    <BackButton label="Weaker ties" focus={focusBack} onBack={onBack} />
    <div className={styles.detailHead}>
      <span className={styles.rowName}>{countWords(group.members.length, "wallet", "wallets")}, possibly related</span>
    </div>
    <p className={styles.relation}>{relationSentence(group, names, dev, moved)}</p>
    <dl className={styles.facts}>
      <div><dt>Holds</dt><dd>{bpsPercent(group.shareBps)}</dd></div>
    </dl>
    <ul className={styles.members} aria-label="Wallets">
      {group.members.map((member) => <TieMember key={member} member={member} holder={holders.get(member)} names={names} dev={dev} />)}
    </ul>
    {group.proofs.length > 0 ? <section className={styles.part} aria-label="Transfers">
      <h4 className={styles.partHead}>{group.proofs.length >= 10 ? "Examples" : "Transfers"}</h4>
      <ul className={styles.evidence}>
        {legKeys(group.proofs).map(({ leg, key }) => <LegItem key={key} leg={leg} units={units} links={links} names={names} dev={dev} />)}
      </ul>
    </section> : null}
  </div>;
}

/** What the engine left out to bound its answer, under the map (links) or the list (ties): "+12 links not shown". */
function Omitted({ count, one, many }: Readonly<{ count: number; one: string; many: string }>) {
  return count > 0 ? <p className={styles.dust}>+{countWords(count, one, many)} not shown</p> : null;
}

const MEDIUM_SHOWN = 8;

/** Weaker ties, the largest first: what ties them and the share they hold, eight then the rest on a press. */
function MediumRows({ links, all, onAll, returnTo, onOpen }: Readonly<{
  links: CoinLinks;
  /** Every tie shown (held above, so Back from a tie keeps the list as it was). */
  all: boolean; onAll: () => void;
  /** The tie just closed: its row takes focus again. */
  returnTo: string | null;
  onOpen: (group: MediumGroup) => void;
}>) {
  const groups = sortedMedium(links);
  const shown = all ? groups : groups.slice(0, MEDIUM_SHOWN);
  const head = possibleLine(links);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (returnTo !== null) list.current?.querySelector<HTMLElement>(`[data-tie="${CSS.escape(returnTo)}"]`)?.focus({ preventScroll: true });
  }, [returnTo]);
  const more = useShowMore(list, all, MEDIUM_SHOWN, onAll);
  return <div className={styles.rows}>
    {head ? <p className={styles.possible}>{head}</p> : null}
    {groups.length > 0 ? <div className={styles.tieHead} aria-hidden="true"><span>Tie</span><span>Holds</span></div> : null}
    {groups.length > 0 ? <ol ref={list} className={styles.clusters} aria-label="Weaker ties">
      {shown.map((group) => <li key={mediumKey(group)}>
        <BoardAction surface="plain" className={styles.tieRow} data-tie={mediumKey(group)} onClick={() => onOpen(group)}
          aria-label={`${RELATION_LABELS[group.relation]}, ${countWords(group.members.length, "wallet", "wallets")}, holds ${bpsPercent(group.shareBps)}`}>
          <span className={styles.rowName}>{RELATION_LABELS[group.relation]} <span className={styles.tieCount}>· {countWords(group.members.length, "wallet", "wallets")}</span></span>
          <span className={styles.figure}>{bpsPercent(group.shareBps)}</span>
        </BoardAction>
      </li>)}
    </ol> : null}
    {groups.length > shown.length ? <BoardAction surface="plain" className={styles.more} onClick={more}>Show {groups.length - shown.length} more</BoardAction> : null}
    <Omitted count={links.mediumGroupsOmitted} one={groups.length > 0 ? "more" : "weaker tie"} many={groups.length > 0 ? "more" : "weaker ties"} />
  </div>;
}

/** A wallet's first funder, when it came from outside the map (a holder funder is already a Strong link). */
function FunderLine({ holder, units, links, names, dev, member = false }: Readonly<{
  holder: LinkedHolder; units: LinkedUnits; links: CoinLinks; names: ReadonlyMap<string, string>; dev: string | null;
  /** In a group's list: names the member it funded. */
  member?: boolean;
}>) {
  const funder = holder.funder;
  const url = useExplorerUrl("tx", funder?.digest ?? null);
  // A holder funder that is a wallet is already a Strong "first sent" link; a listed one (an exchange) is not.
  const listed = funder?.service ?? (funder?.isHolder ? links.holders.find((each) => each.address === funder.address)?.service ?? null : null);
  if (!funder || (funder.isHolder && !listed)) return null;
  const { priced, ticker } = coinWords(funder.amount, funder.coinType, units, links);
  const who = listed ? <b className={styles.serviceName}>{listed.name}</b> : <WalletName address={funder.address} names={names} dev={dev} />;
  return <p className={styles.funder}>
    <span>{member ? <>{who} first funded <WalletName address={holder.address} names={names} dev={dev} /></> : <>First funded by {who}</>}{priced || ticker ? <> · {priced ?? ticker}</> : null} · {localDay(funder.timestampMs)}</span>
    {url ? <span className={styles.proof}><a href={url} target="_blank" rel="noreferrer">View transaction</a></span> : null}
  </p>;
}

/** Where a wallet outside groups stands: a service left out by rule, its weaker ties (each opens), or no ties. */
function WalletStatus({ links, holder, onOpenTie }: Readonly<{
  links: CoinLinks; holder: LinkedHolder; onOpenTie: (group: MediumGroup) => void;
}>) {
  const service = serviceStatus(holder);
  if (service) return <p className={styles.status}><LinkIcon aria-hidden="true" />{service}</p>;
  const ties = sortedMedium(links).filter((group) => group.members.includes(holder.address));
  if (ties.length === 0) {
    return <p className={styles.status}><LinkIcon aria-hidden="true" />{unlinkedStatus(links)}</p>;
  }
  return <ul className={styles.ties} aria-label="Weaker ties">
    {ties.map((group) => <li key={mediumKey(group)}>
      <BoardAction surface="plain" className={styles.tieRow} onClick={() => onOpenTie(group)}>
        <span className={styles.rowName}>Weaker tie · {RELATION_LABELS[group.relation]} <span className={styles.tieCount}>· {countWords(group.members.length, "wallet", "wallets")}</span></span>
        <span className={styles.figure}>{bpsPercent(group.shareBps)}</span>
      </BoardAction>
    </li>)}
  </ul>;
}

/**
 * One unlinked wallet: who it is, how much it holds (the hero), that nothing links it, then its
 * wallet page for PnL, positions and trades. The name is plain here: Open wallet is the one way on.
 */
function WalletDetail({ links, holder, rank, units, names, dev, backLabel, focusBack, onBack, onOpenTie }: Readonly<{
  links: CoinLinks; holder: LinkedHolder; rank: number; units: LinkedUnits; names: ReadonlyMap<string, string>; dev: string | null;
  /** What Back returns to: the groups, or the holders when nothing is linked. */
  backLabel: string;
  focusBack: boolean;
  onBack: () => void;
  onOpenTie: (group: MediumGroup) => void;
}>) {
  const inflows = links.inflows.filter((inflow) => inflow.to === holder.address);
  const name = holder.service?.name ?? names.get(holder.address);
  const label = name ?? shortAddress(holder.address);
  const explorer = useWalletExplorer(holder.address);
  const amount = units.decimals === null ? null : atomsValue(holder.balance, units.decimals);
  return <div className={styles.detail}>
    <BackButton label={backLabel} focus={focusBack} onBack={onBack} />
    <div className={styles.walletHead}>
      <span className={styles.rank}>#{rank}</span>
      <span className={styles.walletTitle} data-name={name ? "" : undefined} title={holder.address}>{label}</span>
      {holder.service ? <span className={styles.badge}>{SERVICE_LABELS[holder.service.kind]}</span> : null}
      {holder.address === dev ? <span className={styles.badge}>DEV</span> : null}
      {holder.bundled ? <FromSniper /> : null}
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
    <WalletStatus links={links} holder={holder} onOpenTie={onOpenTie} />
    <FunderLine holder={holder} units={units} links={links} names={names} dev={dev} />
    {inflows.length > 0 ? <Inflows inflows={inflows} units={units} links={links} names={names} dev={dev} limit={3} /> : null}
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
  const history = historyLine(links);
  const subline = [
    links.clusters.length > 1 ? `${links.clusters.length} groups hold ${bpsPercent(links.linkedShareBps)} in all` : null,
    unlinkedLine(links),
  ].filter(Boolean).join(" · ");
  return <div className={styles.head}>
    {top
      ? <p className={styles.headline}>Possibly one owner holds <b data-state={linkedState(links)}>{bpsPercent(top.shareBps)}</b> of supply</p>
      : <p className={styles.headline}>{linkedHeadline(links)}</p>}
    {subline ? <p className={styles.subline}>{subline}</p> : null}
    {history ? <p className={styles.history}>{history}</p> : null}
    {updatedAt !== null ? <Updated at={updatedAt} /> : null}
  </div>;
}

/** Third read: the group list, or the open group or wallet. */
function SidePanel({ links, ranked, allHolders, onAllHolders, series, units, names, dev, fresh, selection, openCluster, openMedium, openWallet, returnTo, returnTie, focusBack, listTab, onListTab, allTies, onAllTies, onSelect, onBack }: Readonly<{
  links: CoinLinks; series: ReadonlyMap<number, string>; units: LinkedUnits; names: ReadonlyMap<string, string>; dev: string | null;
  /** The wallets drawn on the map, largest first: only they can be opened. */
  ranked: readonly RankedHolder[]; allHolders: boolean; onAllHolders: () => void;
  fresh: Fresh; selection: LinkedSelection;
  openCluster: HolderCluster | null; openMedium: MediumGroup | null; openWallet: LinkedHolder | null; returnTo: string | null;
  listTab: ListTab; onListTab: (tab: ListTab) => void;
  returnTie: string | null; allTies: boolean; onAllTies: () => void;
  /** The keyboard opened the detail: its Back takes focus. */
  focusBack: boolean;
  onSelect: (selection: LinkedSelection) => void; onBack: () => void;
}>) {
  if (openCluster && selection?.kind === "cluster") {
    return <ClusterDetail links={links} cluster={openCluster} series={series} units={units} names={names} dev={dev} fresh={fresh} focusBack={focusBack}
      tab={selection.tab} link={selection.link} onBack={onBack}
      onTab={(tab) => onSelect({ ...selection, tab, link: undefined })} />;
  }
  const openTie = (group: MediumGroup) => onSelect({ kind: "medium", key: mediumKey(group) });
  if (openMedium) {
    return <MediumDetail links={links} group={openMedium} units={units} names={names} dev={dev} focusBack={focusBack} onBack={onBack} />;
  }
  if (openWallet) {
    return <WalletDetail links={links} holder={openWallet} rank={links.holders.indexOf(openWallet) + 1} units={units}
      names={names} dev={dev} backLabel={links.clusters.length > 0 || hasTies(links) ? "All groups" : "Top holders"} focusBack={focusBack} onBack={onBack} onOpenTie={openTie} />;
  }
  const ties = hasTies(links);
  if (links.clusters.length === 0 && !ties) {
    // Nothing linked: the wallets themselves, largest first, so the side reads at once and the keyboard has a way in.
    if (ranked.length === 0) return <EmptyState icon={<MapIcon />} title="No holders yet" />;
    return <HolderRows ranked={ranked} all={allHolders} onAll={onAllHolders} names={names} dev={dev} returnTo={returnTo}
      onOpen={(holder) => onSelect({ kind: "wallet", address: holder.address })} />;
  }
  const groups = <ClusterRows links={links} series={series} fresh={fresh} returnTo={returnTo}
    onOpen={(cluster) => onSelect({ kind: "cluster", anchor: cluster.members[0]!, tab: "wallets" })} />;
  if (!ties) return groups;
  const tiesLabel = countLabel("Weaker ties", sortedMedium(links).length, links.mediumGroupsOmitted);
  const tieRows = <MediumRows links={links} all={allTies} onAll={onAllTies} returnTo={returnTie} onOpen={openTie} />;
  // With no groups there is nothing to choose between: the ties under a plain heading.
  if (links.clusters.length === 0) return <div className={styles.lists}><h4 className={styles.partHead}>{tiesLabel}</h4>{tieRows}</div>;
  return <div className={styles.lists}>
    <SegTabs size="sm" aria-label="Group lists" value={listTab} onValueChange={onListTab}
      items={[{ value: "groups", label: `Groups · ${links.clusters.length}` }, { value: "weaker", label: tiesLabel }]} />
    {listTab === "weaker" ? tieRows : groups}
  </div>;
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();
const NOTE = (links: CoinLinks, weaker = false) => links.balanceHistory === "none"
  ? "This presale’s holders have no transfer history to read."
  : links.clusters.length === 0 && !hasTies(links)
    ? `Checked ${links.history === null || links.history.watched === 0 ? "transfers of this coin" : "transfers"}, buys made for another wallet and gas payments among the top ${links.holders.length} holders. None tie two of them together${reading(links) ? " so far" : ""}.`
  : weaker
    ? `Possibly related, not proof. From shared wallets and one-way transfers among the top ${links.holders.length} holders.`
    : `Possibly one owner, not proof. From transfers and gas payments among the top ${links.holders.length} holders.`;

/** What the side has open, found again in each refresh, and which list and note it shows. */
function opened(selection: LinkedSelection, shown: CoinLinks, placed: Placed, pickedList: ListTab | null) {
  // Cluster ids are per answer, so an open group is held by one of its wallets.
  const anchor = selection?.kind === "cluster" ? selection.anchor : null;
  const address = selection?.kind === "wallet" ? selection.address : null;
  // A weaker tie is held by its relation, wallet and members; a refresh that changes them closes it.
  const openMedium = selection?.kind === "medium" ? sortedMedium(shown).find((group) => mediumKey(group) === selection.key) ?? null : null;
  const listTab: ListTab = pickedList ?? (shown.clusters.length === 0 ? "weaker" : "groups");
  const openCluster = anchor === null ? null : shown.clusters.find((cluster) => cluster.members.includes(anchor)) ?? null;
  // A wallet that a refresh shrank to dust has no bubble any more: its detail closes with it.
  const openWallet = address === null || !placed.nodes.some((node) => node.address === address) ? null
    : shown.holders.find((holder) => holder.address === address) ?? null;
  const nothingOpen = openCluster === null && openMedium === null && openWallet === null;
  // Nothing linked still lists the wallets; the side is empty only when there are none to list.
  const empty = nothingOpen && shown.clusters.length === 0 && !hasTies(shown) && placed.nodes.length === 0;
  // The note follows what the side shows: a tie, or the ties list (a stale selection falls back to the list).
  const weakerShown = openMedium !== null
    || (nothingOpen && hasTies(shown) && (shown.clusters.length === 0 || listTab === "weaker"));
  return { anchor, openCluster, openMedium, openWallet, listTab, empty, weakerShown };
}

/** Scrolls the side into view only where it sits under the map (phones); beside it, the page stays put. */
function revealSide(side: HTMLDivElement | null, mapColumn: HTMLDivElement | null) {
  if (side === null) return;
  const below = side.getBoundingClientRect().top >= (mapColumn?.getBoundingClientRect().bottom ?? Infinity) - 1;
  if (below) side.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
}

/** The side's selection and how it returns: the list tab and the row that takes focus back. */
function useLinkedSelection(shown: CoinLinks, placed: Placed, side: RefObject<HTMLDivElement | null>, mapColumn: RefObject<HTMLDivElement | null>) {
  const [selection, setSelection] = useState<LinkedSelection>(null);
  const [pickedList, setListTab] = useState<ListTab | null>(null);
  const [allTies, setAllTies] = useState(false);
  const [allHolders, setAllHolders] = useState(false);
  const [returnTie, setReturnTie] = useState<string | null>(null);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  // Focus follows a detail the keyboard opened (from a group row); a click on the map leaves it be.
  const [focusBack, setFocusBack] = useState(false);
  const open = opened(selection, shown, placed, pickedList);
  const choose = (next: LinkedSelection) => {
    // Drawn at once (React's way to scroll to what a change renders), so the detail can scroll into view.
    flushSync(() => {
      setFocusBack(side.current?.contains(document.activeElement) ?? false);
      // A new choice is the reader's own move: no list row should take focus back for an older one.
      setReturnTo(null);
      setReturnTie(null);
      setSelection(next);
    });
    if (next !== null) revealSide(side.current, mapColumn.current);
  };
  const back = () => {
    const wallet = selection?.kind === "wallet" ? selection.address : null;
    setReturnTo(open.anchor ?? wallet);
    // A wallet past the first eight: show them all so its row can take focus.
    if (wallet !== null && rankedHolders(shown, placed).findIndex(({ holder }) => holder.address === wallet) >= HOLDERS_SHOWN) setAllHolders(true);
    // Back from a tie lands on the ties, at its row, wherever it was opened from.
    const tie = selection?.kind === "medium" ? selection.key : null;
    setReturnTie(tie);
    if (tie !== null) {
      setListTab("weaker");
      // A tie opened from a wallet may sit past the first eight: show them all so its row can take focus.
      if (sortedMedium(shown).findIndex((group) => mediumKey(group) === tie) >= MEDIUM_SHOWN) setAllTies(true);
    }
    setSelection(null);
  };
  const onListTab = (tab: ListTab) => {
    // A tab switch is the reader's own move: the rows it mounts must not pull focus back to a closed detail.
    setReturnTo(null);
    setReturnTie(null);
    setListTab(tab);
  };
  return { ...open, selection, onListTab, allTies, setAllTies, allHolders, setAllHolders, returnTo, returnTie, focusBack, choose, back };
}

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
  const ranked = useMemo(() => rankedHolders(shown, placed), [shown, placed]);
  const side = useRef<HTMLDivElement>(null);
  const mapColumn = useRef<HTMLDivElement>(null);
  const { selection, openCluster, openMedium, openWallet, listTab, onListTab, allTies, setAllTies, allHolders, setAllHolders, returnTo, returnTie,
    focusBack, choose, back, empty, weakerShown } = useLinkedSelection(shown, placed, side, mapColumn);

  return <div className={styles.frame}><div className={styles.view}>
    <Headline links={shown} updatedAt={updatedAt} />
    <div ref={mapColumn} className={styles.mapColumn}>
      <BubbleMap links={shown} placed={placed} series={series} names={names} dev={dev} fresh={fresh} onBusy={onBusy}
        selectedCluster={openCluster?.id ?? null} selectedWallet={openWallet?.address ?? null}
        selectedMembers={openMedium ? new Set(openMedium.members) : null} onSelect={choose} />
      {placed.dust > 0 ? <p className={styles.dust}>+{countWords(placed.dust, "wallet", "wallets")} under 0.01% not drawn</p> : null}
      <Omitted count={shown.linksOmitted} one="link" many="links" />
    </div>
    <div ref={side} className={styles.side} data-empty={empty ? "" : undefined}>
      <SidePanel links={shown} ranked={ranked} allHolders={allHolders} onAllHolders={() => setAllHolders(true)} series={series} units={units} names={names} dev={dev} fresh={fresh} selection={selection} openCluster={openCluster}
        openMedium={openMedium} openWallet={openWallet} returnTo={returnTo} returnTie={returnTie} focusBack={focusBack} listTab={listTab} onListTab={onListTab}
        allTies={allTies} onAllTies={() => setAllTies(true)}
        onSelect={choose} onBack={back} />
      {empty ? null : <p className={styles.note}>{NOTE(shown, weakerShown)}</p>}
    </div>
  </div></div>;
}
