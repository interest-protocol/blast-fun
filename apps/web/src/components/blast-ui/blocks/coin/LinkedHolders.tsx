"use client";

import { forceCollide, forceLink, forceSimulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { hierarchy, pack } from "d3-hierarchy";
import { select } from "d3-selection";
import "d3-transition";
import { mapZoom, MAX_ZOOM, MIN_ZOOM, PANS, SIZE } from "./wallet-map-zoom.ts";
import { zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { readFunderBalance, SUI } from "./wallet-activity.ts";
import { DEFAULT_LAYERS, WALLET_LAYERS, keyWallets, flowOrder, flowKey, groupPreview, primaryHoldings, walletTrail, type Layers, type Flow } from "./wallet-layers.ts";
import { useEndReached } from "#web/lib/use-end-reached.ts";
import { activityTime } from "../profile/activity-time.ts";
import { useWalletTrail } from "./use-wallet-trail.ts";
import { LayerControls, WalletTiers } from "./WalletTiers.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { pollInterval } from "#web/lib/query/polling.ts";
import { burnAddress, connectionStrength, flowStrength } from "./wallet-connections.ts";
import { flushSync } from "react-dom";
import { createContext, useContext, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { CoinLinks, HolderCluster, HolderLink, LinkedHolder, LinkInflow, LinkLeg, LinkProof, MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";
import { atomsValue, countWords, NO_VALUE, localDay, shortQty } from "@blast/core/web/format.ts";
import { holderAddress } from "./holder-address.ts";
import { walletPagePath } from "@blast/core/web/contracts/wallet-page.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { CopyButton } from "#web/components/blast-ui/CopyButton.tsx";
import { PendingStatus, SkeletonLine, SkeletonText } from "#web/components/blast-ui/Skeleton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { IconButton, IconButtonLink } from "#web/components/blast-ui/kit/IconButton.tsx";
import { ExternalIcon, LinkIcon, MapIcon, MinusIcon, PlusIcon, PreviousIcon, ReplayIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { Seg, SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { TagButton } from "#web/components/blast-ui/kit/Tag.tsx";
import { T3 } from "#web/components/blast-ui/motion-tokens.ts";
import { useExplorerUrl, useWalletExplorer } from "#web/components/blast-ui/use-wallet-explorer.ts";
import {
  allGroupsShare, directReceipt, evidenceNote, memberDirection, outsideFunding, groupEvidence, hasTies, historyLine, largestCluster, linkedHeadline, mediumKey, possibleLine, sentBothWays, tieLabel,
  serviceStatus, soldFact, soldText, sortedMedium, unlinkedLine, unlinkedStatus, withMapSupply, type LinkedUnits,
} from "./linked-holders.ts";
import { share as supplyShare } from "./distribution-model.ts";
import { SERVICE_LABELS } from "./service-wallets.ts";
import { FROM_SNIPER } from "./wallet-tags.ts";
import { developer as devRole, walletRoles, type WalletRole } from "./wallet-roles.ts";
import tones from "./WalletTiers.module.css";
import styles from "./LinkedHolders.module.css";

const NO_ROLES: ReadonlyMap<string, WalletRole> = new Map();
const WalletRoles = createContext(NO_ROLES);
const ReadTime = createContext<number | null>(null);

/**
 * A coin's possibly linked holders: the verdict, the map and the groups behind it. Takes the
 * validated links read. An open trail can request public wallet receipts and balances.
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

/** The marble's light, from the highlight to the rim. */
const MARBLE_STOPS = [["0%", "hot"], ["14%", "light"], ["52%", "base"], ["88%", "deep"], ["100%", "rim"]] as const;
const TICKS = 150;
/** Room between linked wallets, so the line and arrow between them read. */
const GAP = 4;

type Node = SimulationNodeDatum & { address: string; cluster: number | null; group: string; r: number };
type Edge = SimulationLinkDatum<Node> & { key: string; kind: HolderLink["kind"]; cluster: number };
/** The drawn wallets and links. */
type Placed = Readonly<{ nodes: readonly Node[]; edges: readonly Edge[] }>;
/** An unlinked wallet under one basis point (0.01%) is too small to draw. */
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
  const visible = links.liveSupply === 0n ? unlinked : unlinked.filter((holder) => holder.shareBps >= DUST_BPS);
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
  return { nodes, edges };
}

/** Fit just this group. The overview keeps its absolute scale. Here even a near-empty
 * wallet has a readable marker, and the figures give the actual shares of supply. */
function focusGroup(placed: Placed, cluster: HolderCluster, link: HolderLink | undefined): Placed {
  const members = placed.nodes.filter(node => node.cluster === cluster.id);
  const largest = Math.max(...members.map(node => node.r), Number.EPSILON);
  const pair = members.length === 2;
  const root = hierarchy<{ node?: Node; children?: { node: Node }[] }>({ children: members.map(node => ({ node })) })
    .sum(item => item.node ? Math.max(item.node.r / largest, .55) ** 2 : 0);
  const packed = pack<typeof root.data>().size([54, 54]).padding(5)(root);
  const nodes = packed.leaves().map(({ data, x, y, r }, index) => {
    const node = data.node!;
    const left = link ? node.address === link.from : index === 0;
    return pair
      ? { ...node, x: left ? 21 : 79, y: 50, r: Math.max(11, 16 * node.r / largest) }
      : { ...node, x: x + 23, y: y + 21, r };
  });
  const byAddress = new Map(nodes.map(node => [node.address, node]));
  const edges = placed.edges.filter(edge => edge.cluster === cluster.id && (!pair || !link || edge.key === linkKey(link))).map(edge => ({
    ...edge, source: byAddress.get((edge.source as Node).address)!, target: byAddress.get((edge.target as Node).address)!,
  }));
  return { nodes, edges };
}

/** A line from edge to edge of the two bubbles, so the arrowhead lands on the receiver's rim. */
function segment(edge: Pick<Edge, "source" | "target">) {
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
    return [{ anchor: cluster.members[0]!, cluster: cluster.id, share: supplyShare(cluster.balance, links.liveSupply), x, y, below }];
  });
}

// ---------------------------------------------------------------------------------------------

/** What the reader has open: a group (optionally at one link's proof), a weaker tie (by `mediumKey`) or one wallet. */
export type LinkedSelection =
  | Readonly<{ kind: "cluster"; anchor: string; member?: string; link?: string }>
  | Readonly<{ kind: "medium"; key: string; member?: string }>
  | Readonly<{ kind: "wallet"; address: string }>
  | null;
/** The side list's two lists when weaker ties exist. */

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
/** A gesture ending this close to the fit snaps back to it, so the page scrolls over the map again. */
const SNAP = 0.08;
/** The strong ease-out (`--ease-std`) as a function, for the zoom buttons' transition. */
const easeOut = (t: number) => 1 - (1 - t) ** 4;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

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

type GroupFocus = Readonly<{ cluster: HolderCluster | MediumGroup; link?: HolderLink; units: LinkedUnits }>;

function focusedMap(overview: Placed, focus: GroupFocus, links: CoinLinks): Placed {
  const { cluster, link } = focus;
  if ("grade" in cluster) return focusGroup(overview, cluster, link);
  if (!link) return overview;
  // A direct weaker tie can include dust filtered out of the overview.
  const pair = [link.from, link.to].map(address => links.holders.find(holder => holder.address === address)!);
  const max = Math.max(...pair.map(holder => Number(holder.balance)), 1);
  const nodes = pair.map((holder, index): Node => ({
    address: holder.address, cluster: null, group: "", x: index === 0 ? 21 : 79, y: 50,
    r: Math.max(11, 16 * Math.sqrt(Number(holder.balance) / max)),
  }));
  return { nodes, edges: [{ key: linkKey(link), kind: link.kind, cluster: cluster.id, source: nodes[0]!, target: nodes[1]! }] };
}

function mapTitle(focus: GroupFocus | null, links: CoinLinks) {
  if (!focus) return linkedHeadline(links);
  return "relation" in focus.cluster ? "Direct transfer between two wallets" : countWords(focus.cluster.members.length, "linked wallet", "linked wallets");
}

function BubbleMap({ links, transform, placed: overview, series, names, dev, focus, selectedWallet, selectedMembers, fresh, onSelect, onBusy }: Readonly<{
  transform: RefObject<ZoomTransform>; links: CoinLinks; placed: Placed; series: ReadonlyMap<number, string>;
  names: ReadonlyMap<string, string>; dev: string | null;
  focus: GroupFocus | null; selectedWallet: string | null;
  /** An open weaker tie's wallets: they stay lit, the rest dim. */
  selectedMembers: ReadonlySet<string> | null;
  fresh: Fresh;
  onSelect: (selection: LinkedSelection) => void;
  /** True while the pointer rests on a bubble or holds the map: refreshes wait until it lets go. */
  onBusy: (busy: boolean) => void;
}>) {
  const cluster = focus?.cluster;
  const activeLink = focus?.link;
  const placed = useMemo(() => focus ? focusedMap(overview, focus, links) : overview, [overview, focus, links]);
  const svg = useRef<SVGSVGElement>(null);
  const scene = useRef<SVGGElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null);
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
  // Switching between the overview and close-up removes the hovered node.
  useEffect(() => () => onBusy(false), [onBusy]);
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
  const labels = useMemo(() => cluster ? [] : groupLabels(links, placed, series), [links, placed, series, cluster]);
  const developer = cluster ? null : placed.nodes.find(node => node.address === dev);
  const placeChips = useEffectEvent(() => {
    const width = svg.current?.clientWidth ?? 0;
    for (const chip of chips.current?.children ?? []) {
      const element = chip as HTMLElement;
      const [x, y] = transform.current.apply([Number(element.dataset.x), Number(element.dataset.y)]);
      element.inert = x < 0 || x > SIZE || y < 0 || y > SIZE;
      if (element.hasAttribute("data-dev") && developer && width) {
        // Keep the tag on its bubble, clear of the percentage and inside the clipped map.
        const radius = developer.r * transform.current.k * width / SIZE;
        const offset = radius < 22 ? 0 : (y < 50 ? 1 : -1) * 1.375;
        element.style.left = `clamp(1.5rem, ${x}%, 100% - 1.5rem)`;
        element.style.top = `clamp(1rem, ${y}% + ${offset}rem, 100% - 1rem)`;
      } else {
        element.style.left = `${x}%`;
        element.style.top = `${y}%`;
      }
    }
  });
  useLayoutEffect(() => placeChips(), [labels, developer]);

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
    const observer = new ResizeObserver(() => { placeChips(); placeShares(); });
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
    if (transform.current !== zoomIdentity) selection.call(behavior.transform, transform.current);
    return () => {
      selection.interrupt().on(".zoom", null);
    };
  }, [transform]);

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
  const dimmed = (address: string) =>
    (!focus && selectedWallet !== null && address !== selectedWallet)
    || (selectedMembers !== null && !selectedMembers.has(address));

  return <>
  <div className={styles.well} data-focused={focus ? "" : undefined}>
    <svg ref={svg} className={styles.map} viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={mapTitle(focus, links)}
      onPointerLeave={() => { setHover(null); setBusy("hover", false); }}
      onClick={(event) => { if (!focus && event.target === event.currentTarget) onSelect(null); }}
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
            rx={node.r * 0.92} ry={node.r * 0.36} fill={`url(#${markers}-shadow)`} data-dim={dimmed(node.address) ? "" : undefined} />)}
        </g>
        {placed.edges.map((edge) => {
          const line = segment(edge);
          const on = activeLink ? linkKey(activeLink) === edge.key : cluster?.id === edge.cluster;
          const name = cluster && "relation" in cluster ? "rest" : on ? series.get(edge.cluster) ?? "rest" : "none";
          return <g key={edge.key} className={styles.edge} data-on={on ? "" : undefined} data-new={fresh.links.has(edge.key) ? "" : undefined}
            onClick={() => onSelect(cluster && "relation" in cluster ? { kind: "medium", key: mediumKey(cluster) }
              : { kind: "cluster", anchor: (edge.source as Node).address, link: edge.key })}>
            <line {...line} className={styles.hit} />
            <line {...line} className={styles.line} data-series={name} data-kind={edge.kind} markerEnd={`url(#${markers}-${name})`} />
          </g>;
        })}
        {placed.nodes.map((node) => <circle key={node.address} cx={node.x} cy={node.y} r={node.r}
          className={styles.bubble}
          data-series={node.cluster === null ? "none" : series.get(node.cluster) ?? "rest"}
          data-dim={dimmed(node.address) ? "" : undefined}
          data-hover={hover === node.address ? "" : undefined}
          data-selected={selectedWallet === node.address ? "" : undefined}
          data-dev={node.address === dev ? "" : undefined}
          data-service={holders.get(node.address)!.service ? "" : undefined}
          data-new={fresh.members.has(node.address) ? "" : undefined}
          onPointerEnter={() => { setHover(node.address); setBusy("hover", true); }}
          onPointerLeave={() => { setHover(null); setBusy("hover", false); }}
          onClick={() => onSelect({ kind: "wallet", address: node.address })} />)}
        {/* The light over each flat hue: highlight, body, core shade and rim. */}
        <g className={styles.glints} aria-hidden="true">
          {/* Services stay flat: a known exchange or router is not a wallet the groups weigh. */}
          {placed.nodes.filter((node) => !holders.get(node.address)!.service).map((node) => <circle key={node.address} cx={node.x} cy={node.y} r={node.r} fill={`url(#${markers}-shade)`}
            data-dim={dimmed(node.address) ? "" : undefined} />)}
        </g>
        {/* Glass on the coloured marbles only: a window reflection up and to the left. The grey
            wallets stay matte, so the groups catch the eye first. */}
        <g className={styles.glints} aria-hidden="true">
          {placed.nodes.filter((node) => node.cluster !== null).map((node) => {
            const x = (node.x ?? 0) - node.r * 0.34;
            const y = (node.y ?? 0) - node.r * 0.44;
            return <ellipse key={node.address} cx={x} cy={y} rx={node.r * 0.4} ry={node.r * 0.22} transform={`rotate(-32 ${x} ${y})`}
              fill={`url(#${markers}-glint)`} data-dim={dimmed(node.address) ? "" : undefined} />;
          })}
        </g>
      </g>
    </svg>
    {hoveredHolder ? <div ref={tip} className={styles.tip} aria-hidden="true">
      <span className={styles.tipRank}>#{rank.get(hoveredHolder.address)}</span>
      {hoveredHolder.service?.name ?? names.get(hoveredHolder.address) ?? <span className={styles.mono}>{holderAddress(hoveredHolder.address)}</span>}
      {hoveredHolder.service ? <span className={styles.badge}>{SERVICE_LABELS[hoveredHolder.service.kind]}</span> : null}
      {hoveredHolder.address === dev ? <span className={styles.devBadge}>DEV</span> : null}
      <b>{supplyShare(hoveredHolder.balance, links.liveSupply)}</b>
    </div> : null}
    <div ref={chips} className={styles.chips}>
      {developer ? <BoardAction surface="plain" className={styles.chip} data-x={developer.x} data-y={developer.y}
        data-dev="" data-dim={dimmed(developer.address) ? "" : undefined} aria-label="Show developer wallet"
        onClick={() => onSelect({ kind: "wallet", address: developer.address })}>DEV</BoardAction> : null}
      {labels.map((label) => <BoardAction surface="plain" key={label.anchor} className={styles.chip} data-x={label.x} data-y={label.y}
        aria-label={`Show group holding ${label.share} of supply`}
        data-below={label.below ? "" : undefined}
        data-dim={selectedWallet !== null || selectedMembers !== null ? "" : undefined}
        onClick={() => onSelect({ kind: "cluster", anchor: label.anchor })}>
        <span className={styles.swatch} data-series={series.get(label.cluster)} />{label.share}
      </BoardAction>)}
    </div>
    <div ref={shares} className={styles.bubbleShares} aria-hidden="true">
      {placed.nodes.map((node) => {
        const holder = holders.get(node.address)!;
        // A service names itself above its share, so a hollow disc never reads as a hole.
        const name = holder.service ? (holder.service.name.length > 10 ? `${holder.service.name.slice(0, 9)}\u2026` : holder.service.name) : null;
        return <span key={node.address} className={styles.bubbleShare} hidden
          data-x={node.x} data-y={node.y} data-r={node.r} data-need={name ? Math.max(48, name.length * 7 + 12) : undefined}
          data-dim={dimmed(node.address) ? "" : undefined}>
          {name ? <span className={styles.bubbleName}>{name}</span> : null}{supplyShare(holder.balance, links.liveSupply)}
        </span>;
      })}
    </div>
    {focus ? <GroupSummary focus={focus} links={links} names={names} fresh={fresh} dev={dev} /> : null}
    {/* Fit comes first, so appearing once zoomed it does not move Zoom in and out. */}
    <div className={styles.zoom}>
      <IconButton className={styles.fit} aria-label="Fit the map" onClick={fit}><ReplayIcon /></IconButton>
      <IconButton aria-label="Zoom in" onClick={() => zoomBy(1.6)}><PlusIcon /></IconButton>
      <IconButton aria-label="Zoom out" onClick={() => zoomBy(1 / 1.6)}><MinusIcon /></IconButton>
    </div>
  </div>
  <TransferCaption focus={focus} links={links} names={names} />
  </>;
}

// ---------------------------------------------------------------------------------------------

function TransferCaption({ focus, links, names }: Readonly<{
  focus: GroupFocus | null; links: CoinLinks; names: ReadonlyMap<string, string>;
}>) {
  const roles = useContext(WalletRoles);
  if (!focus?.link) return null;
  const { link, units, cluster } = focus;
  return <div className={styles.caption} data-pair={cluster.members.length === 2 ? "" : undefined}>
    <span className={tones[roles.get(link.from)?.tone ?? "holder"]}>{names.get(link.from) ?? holderAddress(link.from)}</span>
    {" "}{linkWords(link, units, links)}{" "}
    <span className={tones[roles.get(link.to)?.tone ?? "holder"]}>{names.get(link.to) ?? holderAddress(link.to)}</span>
    {link.count > 1 ? <> · Total across {link.count} transactions</> : null}
  </div>;
}

/**
 * The verb between two wallets. A transfer, buy or first funding names what moved in the coin that
 * moved (this coin, SUI, a stable, another Blast coin) once its symbol and decimals are known.
 */
function linkWords(link: HolderLink, units: LinkedUnits, links: CoinLinks): ReactNode {
  const { ticker, priced } = coinWords(link.kind === "gas" ? 0n : link.amount, link.coinType, units, links);
  return LINK_WORDS[link.kind](priced ?? ticker, priced);
}

/** What moved, in that coin: "2,000 USDC" when its decimals are known, the ticker alone when not. */
function assetInfo(coinType: string, units: LinkedUnits, links: CoinLinks) {
  if (coinType === links.coin) return units;
  if (coinType === SUI) return { symbol: "SUI", decimals: 9 };
  const known = links.coins.get(coinType);
  if (known?.symbol) return known;
  const name = coinType.split("<")[0]?.split("::").at(2);
  return { symbol: name?.slice(0, 12) ?? "Token", decimals: known?.decimals ?? null };
}

function coinWords(amount: bigint, coinType: string, units: LinkedUnits, links: CoinLinks): Readonly<{ ticker: ReactNode; priced: ReactNode }> {
  const coin = assetInfo(coinType, units, links);
  const value = coin?.decimals == null ? null : atomsValue(amount, coin.decimals);
  const ticker = coin?.symbol ? <span className={styles.asset}>
    <CoinMark coin={{ key: coinType, coinType, iconUrl: coinType === links.coin ? units.iconUrl ?? null : null, symbol: coin.symbol }} size={16} showInitial />
    {coinType === SUI ? <span className="sr-only">SUI</span> : <span className="ticker">{coin.symbol}</span>}
  </span> : null;
  return { ticker, priced: value !== null && value > 0 && ticker ? <strong className={styles.amount}>{smallQty(value)} {ticker}</strong> : null };
}

/** An amount that may be a fraction of one coin (gas in SUI): two significant digits under 1, never a bare 0. */
const smallQty = (value: number) => (value >= 1 ? shortQty(value) : value.toLocaleString("en-US", { maximumSignificantDigits: 2 }));

/** Each direction has its own amount. The indexer only gives totals for repeated sends. */
function EvidenceItem({ link, units, links, names, dev, on, direction }: Readonly<{
  link: Flow; units: LinkedUnits; links: CoinLinks; names: ReadonlyMap<string, string>; dev: string | null; on: boolean; direction: string | null;
}>) {
  return <li data-on={on ? "" : undefined}>
    {["transfer", "asset_transfer", "funded"].includes(link.kind) ? <>
      <span className={styles.route}>
        <PairAction link={link} units={units} links={links} direction={link.observed ? "Earliest seen" : direction} />
      </span>
      <span><WalletName address={link.from} names={names} dev={dev} /> → <WalletName address={link.to} names={names} dev={dev} /></span>
    </> : <>
      <span className={styles.route}>
        <WalletName address={link.from} names={names} dev={dev} />
        {" "}{linkWords(link, units, links)}{" "}
        <WalletName address={link.to} names={names} dev={dev} />
      </span>
      {link.count > 1 && <span>Total across {link.count} transactions</span>}
    </>}
    <Proof first={link.first} last={link.last} count={link.count} />
  </li>;
}

/** Each kind's verb, with what moved when it is known. */
const LINK_WORDS: Record<HolderLink["kind"], (coins: ReactNode, priced: ReactNode) => ReactNode> = {
  gas: () => "paid gas for",
  // Gas reads only as an amount: "paid SUI of gas" says nothing.
  sponsored: (_coins, priced) => priced ? <>paid {priced} of gas for</> : "paid gas for",
  funded: (coins) => coins ? <>first sent {coins} to</> : "first funded",
  sent_for: (coins) => coins ? <>bought or claimed {coins} for</> : "bought or claimed for",
  transfer: (coins) => coins ? <>sent {coins} to</> : "sent coins to",
  asset_transfer: (coins) => coins ? <>sent {coins} to</> : "sent coins to",
};

function Transaction({ at, label, step }: Readonly<{ at: LinkProof; label: string; step?: string }>) {
  const url = useExplorerUrl("tx", at.digest);
  const readAt = useContext(ReadTime);
  const age = readAt !== null && at.timestampMs !== null ? readAt - at.timestampMs : null;
  if (!url && at.timestampMs === null) return null;
  return <span className={step ? styles.range : styles.proof}>
    {step}
    {at.timestampMs !== null && <time data-recent={age !== null && age >= 0 && age < 86_400_000 || undefined} dateTime={new Date(at.timestampMs).toISOString()} title={localDay(at.timestampMs)}>{readAt === null ? localDay(at.timestampMs) : activityTime(new Date(at.timestampMs), readAt)}</time>}
    {url && <IconButtonLink size="lg" href={url} target="_blank" rel="noreferrer" aria-label={label} title={label}>
      <ExternalIcon aria-hidden="true" />
    </IconButtonLink>}
  </span>;
}

function Proof({ first, last, count }: Readonly<{ first: LinkProof; last: LinkProof; count: number }>) {
  if (count === 1) return <Transaction at={last} label="View transaction" />;
  return <>
    <Transaction at={first} label="First transaction" step="First" />
    <Transaction at={last} label="Latest transaction" step="Latest" />
  </>;
}

/** A wallet by its SuiNS name or short address, opening its Blast wallet page (as the Holders list does). */
export function WalletName({ address, names, dev, copy = false }: Readonly<{
  address: string; names: ReadonlyMap<string, string>; dev: string | null; copy?: boolean;
}>) {
  const name = names.get(address);
  const label = name ?? holderAddress(address);
  const role = useContext(WalletRoles).get(address) ?? (address === dev ? devRole : undefined);
  return <span className={role ? [styles.wallet, tones[role.tone]].join(" ") : styles.wallet} data-role={role?.tone}>
    <Link className={styles.address} data-name={name ? "" : undefined} href={walletPagePath(address)} title={address}>{label}</Link>
    {address === dev ? <span className={styles.devBadge}>DEV</span> : null}
    {copy ? <CopyButton className={styles.copy} label={`Copy wallet address for ${label}`} title="Copy wallet address"
      onCopy={async () => { await navigator.clipboard.writeText(address); return true; }} /> : null}
  </span>;
}

function previewShare(trail: ReturnType<typeof groupPreview>, supply: bigint) {
  const held = supplyShare(trail.balance, supply);
  if (!trail.missing || held === NO_VALUE) return held;
  return held.startsWith("<") ? NO_VALUE : "≥" + held;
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
    <div className={styles.rowHead} aria-hidden="true"><span /><span>Groups</span><span>Holds</span><span title="Share of purchased tokens sold">Sold</span></div>
    <ol ref={list} className={styles.clusters} aria-label="Connected wallets">
      {links.clusters.map((cluster, index) => {
        const anchor = cluster.members[0]!;
        const trail = groupPreview(links, cluster.members);
        const held = previewShare(trail, links.liveSupply);
        const strength = trail.rows.length ? flowStrength(trail.rows) : connectionStrength(cluster);
        return <li key={anchor}>
          <BoardAction surface="plain" className={styles.row} data-anchor={anchor} onClick={() => onOpen(cluster)}
            aria-label={`Group ${index + 1}, ${countWords(trail.members.length, "wallet", "wallets")}, holds ${held} of supply, sold ${soldText(cluster.soldBps)} of purchases, ${strength} connection`}>
            <span className={styles.swatch} data-series={series.get(cluster.id) ?? "rest"} aria-hidden="true" />
            <span className={styles.rowName}>Group {index + 1}<span className={styles.strength}>{countWords(trail.members.length, "wallet", "wallets")} · {strength}</span></span>
            <span className={styles.figure} data-new={fresh.held.has(anchor) ? "" : undefined}>{held}</span>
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
function HolderRows({ liveSupply, ranked, all, onAll, names, dev, returnTo, onOpen }: Readonly<{
  /** The drawn wallets, largest first, with their rank among the top holders (`rankedHolders`). */
  liveSupply: bigint;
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
        const label = name ?? holderAddress(holder.address);
        return <li key={holder.address}>
          <BoardAction surface="plain" className={styles.tieRow} data-wallet={holder.address} onClick={() => onOpen(holder)}
            aria-label={`Number ${rank}, ${label}${holder.service ? `, ${SERVICE_LABELS[holder.service.kind]}` : ""}${holder.address === dev ? ", dev" : ""}, holds ${supplyShare(holder.balance, liveSupply)}`}>
            <span className={styles.holderName}>
              <span className={styles.rank}>#{rank}</span>
              <span className={styles.rowName} data-name={name ? "" : undefined} title={holder.address}>{label}</span>
              {holder.service ? <span className={styles.badge}>{SERVICE_LABELS[holder.service.kind]}</span> : null}
              {holder.address === dev ? <span className={styles.devBadge}>DEV</span> : null}
            </span>
            <span className={styles.figure}>{supplyShare(holder.balance, liveSupply)}</span>
          </BoardAction>
        </li>;
      })}
    </ol>
    {ranked.length > shown.length ? <BoardAction surface="plain" className={styles.more} onClick={more}>Show {ranked.length - shown.length} more</BoardAction> : null}
  </div>;
}

const ACTION_LABEL: Record<HolderLink["kind"], string> = {
  funded: "First funding", gas: "Paid gas", sponsored: "Paid gas", sent_for: "Bought or claimed",
  transfer: "Sent", asset_transfer: "Sent",
};

function paymentTone(direction?: string | null, funding = false) {
  if (direction === "Out" || direction === "Sent") return tones.outgoing;
  if (direction === "In" || direction === "Earliest seen" || funding) return tones.incoming;
}

function PairAction({ link, units, links, direction }: Readonly<{ link: HolderLink; units: LinkedUnits; links: CoinLinks; direction?: string | null }>) {
  const { priced, ticker } = coinWords(link.amount, link.coinType, units, links);
  const label = direction ?? ACTION_LABEL[link.kind];
  return <>
    <span className={paymentTone(label, link.kind === "funded")}>{label}</span>
    {link.kind !== "gas" ? priced ?? ticker : null}
    {link.count > 1 ? <small>Total · {link.count} txs</small> : null}
  </>;
}

const FULL_PURCHASE_BPS = 10_000n;

/** Only look up the external sender in the open view. A missing holder row
 * alone tells us nothing about its current balance. */
function FunderBalance({ owner, coin, units }: Readonly<{ owner: string; coin: string; units: LinkedUnits }>) {
  const read = useQuery({
    queryKey: ["blast", "public", "funder-balance", "mainnet", coin, owner],
    enabled: units.mainnet === true,
    queryFn: ({ signal }) => readFunderBalance(owner, coin, signal),
    staleTime: 30_000, retry: false, refetchInterval: query => pollInterval(60_000, query),
  }, useAppQueryClient());
  if (read.isError || read.data === undefined || units.decimals === null) return <>{NO_VALUE}</>;
  return <>{balanceText(BigInt(read.data), units)} {units.symbol}</>;
}

function GroupFacts({ cluster, units, fresh, links }: Readonly<{
  cluster: HolderCluster; units: LinkedUnits; fresh: Fresh; links: CoinLinks;
}>) {
  const bought = units.decimals === null ? null : atomsValue(cluster.boughtMeme, units.decimals);
  const anchor = cluster.members[0]!;
  return <>
    <div>Group holds <b data-new={fresh.held.has(anchor) ? "" : undefined}>{supplyShare(cluster.balance, links.liveSupply)}</b> of supply</div>
      <div>
        <span>Bought {bought !== null && bought > 0 ? <strong>{smallQty(bought)} <span className="ticker">{units.symbol}</span></strong> : NO_VALUE}</span>
        <span>Sold <strong data-new={fresh.sold.has(anchor) ? "" : undefined}>{soldFact(cluster.soldBps)}</strong>{cluster.soldBps !== null && cluster.soldBps <= FULL_PURCHASE_BPS ? <span className={styles.basis}> of purchases</span> : null}</span>
      </div>
  </>;
}

function GroupSummary({ focus, links, names, fresh, dev }: Readonly<{
  focus: GroupFocus; links: CoinLinks; names: ReadonlyMap<string, string>; fresh: Fresh; dev: string | null;
}>) {
  const roles = useContext(WalletRoles);
  const { cluster, units, link } = focus;
  return <>
    <div className={styles.summary}>
      {"grade" in cluster ? <GroupFacts cluster={cluster} units={units} fresh={fresh} links={links} /> : <>
        <div>Together they hold <b>{supplyShare(cluster.balance, links.liveSupply)}</b> of supply</div>
        <div>{connectionStrength(cluster)} connection · {tieLabel(cluster)}</div>
      </>}
    </div>
    {cluster.members.length === 2 && link ? <div className={styles.connection}>
      <span className={styles.endpoint}>{link.from === dev ? <b className={tones.developer}>DEV</b> : null}<span className={tones[roles.get(link.from)?.tone ?? "holder"]}>{names.get(link.from) ?? holderAddress(link.from)}</span></span>
      <span className={styles.via}><PairAction link={link} units={units} links={links} /></span>
      <span className={styles.endpoint}>{link.to === dev ? <b className={tones.developer}>DEV</b> : null}<span className={tones[roles.get(link.to)?.tone ?? "holder"]}>{names.get(link.to) ?? holderAddress(link.to)}</span></span>
    </div> : null}
  </>;
}

function balanceText(balance: bigint, units: LinkedUnits) {
  const amount = units.decimals === null ? null : atomsValue(balance, units.decimals);
  if (amount === null) return NO_VALUE;
  return amount > 0 && amount < 0.0001 ? "<0.0001" : smallQty(amount);
}

type GroupProps = Readonly<{
  links: CoinLinks; units: LinkedUnits; names: ReadonlyMap<string, string>; dev: string | null;
  member?: string; onMember: (member?: string) => void;
}>;

function BalanceCells({ balance, units, supply, checking }: Readonly<{
  balance: bigint | undefined; units: LinkedUnits; supply: CoinLinks["liveSupply"]; checking?: boolean;
}>) {
  return <>
    <span className={styles.share}>{balance !== undefined ? balanceText(balance, units) : checking ? <SkeletonText>00.0K</SkeletonText> : NO_VALUE}</span>
    <span className={styles.share}>{balance !== undefined ? supplyShare(balance, supply) : checking ? <SkeletonText>0.00%</SkeletonText> : NO_VALUE}</span>
  </>;
}

function Balances({ links, group, units, names, dev, member, onMember, trail, initialRows = 40 }: GroupProps & Readonly<{
  group: Pick<HolderCluster, "members" | "balance">;
  trail?: ReturnType<typeof useWalletTrail>;
  initialRows?: number;
}>) {
  const holders = new Map(links.holders.map(holder => [holder.address, holder]));
  const roles = useContext(WalletRoles);
  const [limit, setLimit] = useState(initialRows);
  const more = group.members.length > limit;
  const end = useEndReached(more ? () => setLimit(n => n + 40) : null, limit, 200, "[data-trail-scroll]");
  return <div className={styles.balances}>
    <div className={styles.columns}><span>Wallet</span><span>{units.symbol ?? "Amount"}</span><span>Supply</span></div>
    <ul className={styles.members} aria-label="Wallets">
      {group.members.slice(0, limit).map(address => {
        const holder = holders.get(address);
        const balance = trail ? trail.balances.get(address) : holder?.balance;
        const role = roles.get(address) ?? (address === dev ? devRole : undefined);
        const roleLabel = role?.tone === "holder" ? undefined : role?.label;
        const label = names.get(address) ?? holderAddress(address);
        const selected = member === address;
        return <li key={address} data-selected={selected ? "" : undefined}>
          <div className={styles.identity}>
            <BoardAction surface="plain" className={styles.pick} title={address} aria-pressed={selected}
              aria-label={(trail ? "Trace wallet " : "Show activity for ") + label + (roleLabel ? " (" + roleLabel + ")" : "")} onClick={() => onMember(selected ? undefined : address)}>
              <span className={styles.address} data-name={names.has(address) ? "" : undefined}>{label}</span>
              {role && roleLabel ? <span className={[styles.roleLabel, tones[role.tone]].join(" ")}>{roleLabel}</span> : null}
            </BoardAction>
            <CopyButton className={styles.copy} label={"Copy wallet address for " + label} title="Copy wallet address"
              onCopy={async () => { await navigator.clipboard.writeText(address); return true; }} />
            <IconButtonLink href={walletPagePath(address)} target="_blank" rel="noreferrer" aria-label={"Open profile for " + label} title="Open wallet profile">
              <ExternalIcon />
            </IconButtonLink>
          </div>
          <BalanceCells balance={balance} units={units} supply={links.liveSupply} checking={trail?.checking} />
          {holder?.bundled ? <span className={styles.badgeSlot}><FromSniper /></span> : null}
        </li>;
      })}
    </ul>
    {more && <div ref={end} className={styles.listEnd} aria-hidden="true" />}
    {!trail && <div className={styles.total}><span>Group total</span>
      <span>{balanceText(group.balance, units)}</span><span>{supplyShare(group.balance, links.liveSupply)}</span>
    </div>}
  </div>;
}

function Incoming({ links, group, units, names, dev, member }: Omit<GroupProps, "onMember"> & Readonly<{
  group: HolderCluster | MediumGroup;
}>) {
  const inside = new Set(group.members);
  const outside = links.inflows.filter(row => inside.has(row.to) && !inside.has(row.from) && (!member || row.to === member));
  const funded = outsideFunding(links, group.members).filter(row => row.service && (!member || row.to === member));
  if (!outside.length && !funded.length) return null;
  return <Inflows inflows={outside} units={units} links={links} names={names} dev={dev}>
    {funded.map(row => <li key={row.to}><FunderLine holder={row.holder}
      units={units} links={links} names={names} dev={dev} member /></li>)}
  </Inflows>;
}

function connectionNote(strength: ReturnType<typeof connectionStrength>) {
  switch (strength) {
    case "Weak": return "One-way payments can connect different owners.";
    case "Strong": return "Transfers in both directions. Ownership unverified.";
    case "Mixed": return "Some wallets sent funds both ways. Others only sent one way.";
    case "Limited history": return "Some transaction records are missing.";
  }
}

function ClusterDetail({ links, cluster, series, units, names, dev, member, link, onMember }: GroupProps & Readonly<{
  cluster: HolderCluster; series: ReadonlyMap<number, string>;
  link: string | undefined;
}>) {
  const evidence = groupEvidence(links, cluster);
  const strength = connectionStrength(cluster, evidence);
  const note = evidenceNote(evidence.length, links.linksOmitted);
  const visible = evidence.filter(row => memberDirection(row, member));
  return <div className={styles.detail}>
    <div className={styles.detailHead}>
      <span className={styles.swatch} data-series={series.get(cluster.id) ?? "rest"} aria-hidden="true" />
      <span className={styles.rowName}>Connected wallets · {cluster.members.length}</span>
      <span className={styles.grade}>{strength}</span>
    </div>
    <p className={styles.relation}>{connectionNote(strength)}</p>
    <Balances links={links} group={cluster} units={units} names={names} dev={dev} member={member} onMember={onMember} />
    {visible.length > 0 ? <section className={styles.part}>
      <h4 className={styles.partHead}>{member ? "Activity · " + (names.get(member) ?? holderAddress(member)) : "Within group"}</h4>
      <ul className={styles.evidence} aria-label="Connection evidence">
        {visible.map(row => <EvidenceItem key={linkKey(row)} link={row} units={units} links={links} names={names} dev={dev}
          direction={member ? memberDirection(row, member) : null} on={linkKey(row) === link} />)}
      </ul>
    </section> : null}
    {note ? <p className={styles.note}>{note}</p> : null}
    <Incoming links={links} group={cluster} units={units} names={names} dev={dev} member={member} />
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
  return <BoardAction surface="plain" ref={ref} className={styles.back} onClick={onBack} aria-label={"Back to " + label}>
    <PreviousIcon aria-hidden="true" /><span>{label}</span>
  </BoardAction>;
}

/** This coin reaching wallets from outside the map: who sent it, how much, when. */
function Inflows({ inflows, units, links, names, dev, limit, children }: Readonly<{
  inflows: readonly LinkInflow[]; units: LinkedUnits; links: CoinLinks; names: ReadonlyMap<string, string>; dev: string | null;
  limit?: number;
  /** Rows before the transfers in (members' first funders). */
  children?: ReactNode;
}>) {
  const shown = limit === undefined ? inflows : inflows.slice(0, limit);
  const title = inflows.length ? "Other incoming transfers" : "Excluded services";
  return <section className={styles.part} aria-label={title}>
    <h4 className={styles.partHead}>{title}{shown.length < inflows.length ? ` · ${shown.length} largest of ${inflows.length}${links.inflowsTruncated ? "+" : ""}` : null}</h4>
    <ul className={styles.evidence}>
      {children}
      {shown.map((inflow) => {
        const { priced, ticker } = coinWords(inflow.amount, links.coin, units, links);
        return <li key={`${inflow.from}:${inflow.to}`}>
          <span className={styles.route}><span className={tones.incoming}>Received</span> {priced ?? ticker ?? "coins"}</span>
          <span>
            {inflow.fromService ? <b className={styles.serviceName}>{inflow.fromService.name}</b> : <WalletName address={inflow.from} names={names} dev={dev} />}
             → <WalletName address={inflow.to} names={names} dev={dev} />
          </span>
          {inflow.count > 1 && <span>Total across {inflow.count} transactions</span>}
          <Proof first={inflow.first} last={inflow.last} count={inflow.count} />
        </li>;
      })}
    </ul>
    {links.inflowsTruncated ? <p className={styles.note}>Not every transfer in is listed.</p> : null}
  </section>;
}

/** The sentence under a weaker tie's head: what ties them, around which wallet. */
function relationSentence(group: MediumGroup, names: ReadonlyMap<string, string>, dev: string | null, moved: ReactNode): ReactNode {
  if (sentBothWays(group)) return "Both wallets sent coins to each other. They may have different owners.";
  const via = group.via === null ? null : <WalletName address={group.via} names={names} dev={dev} />;
  const others = group.members.filter((member) => member !== group.via);
  switch (group.relation) {
    case "same_funder": return <>First funded by {via} within 3 days.</>;
    case "received_from": return <>Each got coins from {via} within 3 days.</>;
    case "sent_to": return <>Each sent coins to {via} within 3 days.</>;
    case "pass_through": return <>Coins moved between them through {via}.</>;
    case "one_way_transfer": return <>{via} sent {moved ?? "coins"} to {others.length === 1 ? <WalletName address={others[0]!} names={names} dev={dev} /> : "the others"}.</>;
    case "unvalued_transfer": return "A direct transfer alone doesn’t establish shared ownership.";
    case "busy_holder": return <>{via} has ties to {countWords(others.length, "holder", "holders")}, too many to read as one owner.</>;
  }
}

/** One transfer behind a weaker tie. */
function LegItem({ leg, units, links, names, dev, member }: Readonly<{
  leg: LinkLeg; member?: string; units: LinkedUnits; links: CoinLinks; names: ReadonlyMap<string, string>; dev: string | null;
}>) {
  const { priced, ticker } = coinWords(leg.amount, leg.coinType, units, links);
  const direction = member ? (member === leg.from ? "Out" : "In") : "Sent";
  const at: LinkProof = { digest: leg.digest, checkpoint: leg.checkpoint, txSlot: leg.txSlot, timestampMs: leg.timestampMs };
  return <li>
    <span className={styles.route}><span className={paymentTone(direction)}>{direction}</span> {priced ?? ticker ?? "coins"}</span>
    <span><WalletName address={leg.from} names={names} dev={dev} /> → <WalletName address={leg.to} names={names} dev={dev} /></span>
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

/** Keep potentially overlapping ties separate from disjoint groups. */
function MediumDetail({ links, group, units, names, dev, member, onMember }: GroupProps & Readonly<{
  group: MediumGroup;
}>) {
  const proofs = group.proofs.filter(leg => !member || leg.from === member || leg.to === member);
  const moved = group.coinType === null ? null : coinWords(NO_AMOUNT, group.coinType, units, links).ticker;
  return <div className={styles.detail}>
    <div className={styles.detailHead}>
      <span className={styles.rowName}>Connected wallets · {group.members.length}</span>
      <span className={styles.grade}>{connectionStrength(group)}</span>
    </div>
    <p className={styles.relation}>{relationSentence(group, names, dev, moved)}</p>
    <Balances links={links} group={group} units={units} names={names} dev={dev} member={member} onMember={onMember} />
    {proofs.length > 0 ? <section className={styles.part} aria-label="Transfers">
      <h4 className={styles.partHead}>{group.proofs.length >= 10 ? "Examples" : "Transfers"}</h4>
      <ul className={styles.evidence}>
        {legKeys(proofs).map(({ leg, key }) => <LegItem key={key} member={member} leg={leg} units={units} links={links} names={names} dev={dev} />)}
      </ul>
    </section> : null}
    {directReceipt(group, links) ? <Incoming links={links} group={group} units={units} names={names} dev={dev} member={member} /> : null}
  </div>;
}

/** What the engine left out to bound its answer, under the map (links) or the list (ties): "+12 links not shown". */
function Omitted({ count, one, many }: Readonly<{ count: number; one: string; many: string }>) {
  return count > 0 ? <p className={styles.dust}>+{countWords(count, one, many)} not shown</p> : null;
}

const MEDIUM_SHOWN = 8;

/** Other ties, the largest first: what ties them and the share they hold, eight then the rest on a press. */
function MediumRows({ links, dev, all, onAll, returnTo, onOpen }: Readonly<{
  dev: string | null;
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
    {groups.length > 0 ? <div className={styles.tieHead} aria-hidden="true"><span>Other ties</span><span>Holds</span></div> : null}
    {groups.length > 0 ? <ol ref={list} className={styles.clusters} aria-label="Other ties">
      {shown.map((group) => {
        const trail = groupPreview(links, group.members);
        const held = previewShare(trail, links.liveSupply);
        const wallets = countWords(trail.members.length, "wallet", "wallets");
        const hasDev = dev && trail.members.includes(dev);
        return <li key={mediumKey(group)}>
        <BoardAction surface="plain" className={styles.tieRow} data-tie={mediumKey(group)} onClick={() => onOpen(group)}
          aria-label={`${hasDev ? "DEV " : ""}${tieLabel(group)}, ${wallets}, holds ${held}`}>
          <span className={styles.rowName}>{hasDev && <span className={tones.developer}>DEV </span>}{tieLabel(group)}<span className={styles.strength}>{wallets} · {flowStrength(trail.rows)}</span></span>
          <span className={styles.figure}>{held}</span>
        </BoardAction>
      </li>;
      })}
    </ol> : null}
    {groups.length > shown.length ? <BoardAction surface="plain" className={styles.more} onClick={more}>Show {groups.length - shown.length} more</BoardAction> : null}
    <Omitted count={links.mediumGroupsOmitted} one={groups.length > 0 ? "more" : "other tie"} many={groups.length > 0 ? "more" : "other ties"} />
  </div>;
}

/** A wallet's first funder, when it came from outside the map (a holder funder is already a Strong link). */
function FunderLine({ holder, units, links, names, dev, member = false }: Readonly<{
  holder: LinkedHolder; units: LinkedUnits; links: CoinLinks; names: ReadonlyMap<string, string>; dev: string | null;
  /** In a group's list: names the member it funded. */
  member?: boolean;
}>) {
  const funder = holder.funder;
  if (!funder || burnAddress(funder.address) || holder.service) return null;
  const listed = funder.service ?? links.holders.find(each => each.address === funder.address)?.service;
  if (!member && holder.cluster !== null && funder.isHolder && !listed) return null;
  const { priced, ticker } = coinWords(funder.amount, funder.coinType, units, links);
  const who = listed ? <b className={styles.serviceName}>{listed.name}</b> : <WalletName address={funder.address} names={names} dev={dev} />;
  return <div className={styles.funder}>
    <span className={styles.route}><span className={tones.incoming}>First funding</span> {priced ?? ticker}</span>
    <span>{who} → <WalletName address={holder.address} names={names} dev={dev} /></span>
    {listed ? <span>Service · Excluded from grouping</span> : <span className={styles.sourceInfo}>
      Weak connection{!funder.isHolder && !member ? <> · <FunderBalance owner={funder.address} coin={links.coin} units={units} /></> : null}
    </span>}
    <Transaction at={{ ...funder, txSlot: null }} label="View transaction" />
  </div>;
}

/** Where a wallet outside groups stands: a service left out by rule, its weaker ties (each opens), or no ties. */
function TieDescription({ links, group, units, address, names }: Readonly<{
  links: CoinLinks; group: MediumGroup; units: LinkedUnits; address: string; names: ReadonlyMap<string, string>;
}>) {
  const roles = useContext(WalletRoles);
  const link = directReceipt(group, links);
  if (!link || group.proofs.length > 1) return <>{tieLabel(group)} · {countWords(group.members.length, "wallet", "wallets")}</>;
  const sent = link.from === address;
  const other = sent ? link.to : link.from;
  const { priced, ticker } = coinWords(link.amount, link.coinType, units, links);
  const direction = sent ? "Out" : "In";
  return <><span className={paymentTone(direction)}>{direction}</span> · {priced ?? ticker ?? "coins"} {sent ? "to" : "from"}{" "}
    <span className={[styles.counterparty, tones[roles.get(other)?.tone ?? (sent ? "outgoing" : "incoming")]].join(" ")}>{names.get(other) ?? holderAddress(other)}</span></>;
}

function WalletStatus({ links, holder, units, names, onOpenTie }: Readonly<{
  links: CoinLinks; holder: LinkedHolder; units: LinkedUnits; names: ReadonlyMap<string, string>; onOpenTie: (group: MediumGroup) => void;
}>) {
  const service = serviceStatus(holder);
  if (service) return <p className={styles.status}><LinkIcon aria-hidden="true" />{service}</p>;
  const ties = sortedMedium(links).filter((group) => group.members.includes(holder.address));
  if (ties.length === 0) {
    if (holder.cluster !== null) return null;
    if (holder.funder && !holder.funder.service && !burnAddress(holder.funder.address)) return null;
    return <p className={styles.status}><LinkIcon aria-hidden="true" />{unlinkedStatus(links)}</p>;
  }
  return <ul className={styles.ties} aria-label="Other ties">
    {ties.map((group) => <li key={mediumKey(group)}>
      <BoardAction surface="plain" className={styles.tieRow} onClick={() => onOpenTie(group)}>
        <span className={styles.tieDescription}>{connectionStrength(group)} connection
          <span><TieDescription group={group} links={links} units={units} names={names} address={holder.address} /></span>
        </span>
        <span className={styles.figure}>{supplyShare(group.balance, links.liveSupply)}</span>
      </BoardAction>
    </li>)}
  </ul>;
}

/**
 * One unlinked wallet: who it is, how much it holds (the hero), that nothing links it, then its
 * wallet page for PnL, positions and trades. The name is plain here: Open wallet is the one way on.
 */
function WalletDetail({ links, holder, rank, units, names, dev, onOpenTie }: Readonly<{
  links: CoinLinks; holder: LinkedHolder; rank: number; units: LinkedUnits; names: ReadonlyMap<string, string>; dev: string | null;
  onOpenTie: (group: MediumGroup) => void;
}>) {
  const inflows = links.inflows.filter((inflow) => inflow.to === holder.address);
  const name = holder.service?.name ?? names.get(holder.address);
  const label = name ?? holderAddress(holder.address);
  const explorer = useWalletExplorer(holder.address);
  const amount = units.decimals === null ? null : atomsValue(holder.balance, units.decimals);
  return <div className={styles.detail}>
    <div className={styles.walletHead}>
      <span className={styles.rank}>#{rank}</span>
      <span className={styles.walletTitle} data-focus={!holder.service} data-dev={holder.address === dev} data-name={name ? "" : undefined} title={holder.address}>{label}</span>
      {holder.service ? <span className={styles.badge}>{SERVICE_LABELS[holder.service.kind]}</span> : null}
      {holder.address === dev ? <span className={styles.devBadge}>DEV</span> : null}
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
      {links.liveSupply > NO_AMOUNT && <p className={styles.heroFigure}>{supplyShare(holder.balance, links.liveSupply)} <span className={styles.heroUnit}>of supply</span></p>}
      {amount !== null && amount > 0 && units.symbol ? <p className={styles.heroSub}>{shortQty(amount)}&nbsp;<span className="ticker">{units.symbol}</span></p> : null}
    </div>
    <WalletStatus links={links} holder={holder} units={units} names={names} onOpenTie={onOpenTie} />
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
function Headline({ links, updatedAt, children }: Readonly<{ links: CoinLinks; updatedAt: number | null; children?: ReactNode }>) {
  const top = largestCluster(links);
  const history = historyLine(links);
  const untied = unlinkedLine(links);
  return <div className={styles.head} data-open={children ? "" : undefined}>
    {children ?? <>
      {top && links.balanceHistory !== "snapshot"
        ? <p className={styles.headline}>Largest group holds <b className={tones.group}>{supplyShare(top.balance, links.liveSupply)}</b> of supply</p>
        : <p className={styles.headline}>{linkedHeadline(links)}</p>}
      {links.liveSupply === NO_AMOUNT ? <p className={styles.subline}>Supply unavailable</p> :
        links.clusters.length > 1 && <p className={styles.subline}>{links.clusters.length} groups hold <b>{allGroupsShare(links)}</b></p>}
      {untied && <p className={styles.subline}>{untied.split(/(<?[0-9.,]+%)/).map((part, i) => part.endsWith("%")
        ? <b key={part + i}>{part}</b> : part)}</p>}
    </>}
    {history ? <p className={styles.history}>{history}</p> : null}
    {updatedAt !== null ? <Updated at={updatedAt} /> : null}
  </div>;
}

/** Third read: the group list, or the open group or wallet. */
function SidePanel({ links, ranked, allHolders, onAllHolders, series, units, names, dev, fresh, selection, openCluster, openMedium, openWallet, returnTo, returnTie, allTies, onAllTies, onSelect }: Readonly<{
  links: CoinLinks; series: ReadonlyMap<number, string>; units: LinkedUnits; names: ReadonlyMap<string, string>; dev: string | null;
  /** The wallets drawn on the map, largest first: only they can be opened. */
  ranked: readonly RankedHolder[]; allHolders: boolean; onAllHolders: () => void;
  fresh: Fresh; selection: LinkedSelection;
  openCluster: HolderCluster | null; openMedium: MediumGroup | null; openWallet: LinkedHolder | null; returnTo: string | null;
  returnTie: string | null; allTies: boolean; onAllTies: () => void;
  onSelect: (selection: LinkedSelection) => void;
}>) {
  if (openCluster && selection?.kind === "cluster") {
    return <ClusterDetail links={links} cluster={openCluster} series={series} units={units} names={names} dev={dev}
      member={selectedMember(selection, openCluster)} link={selection.link}
      onMember={member => onSelect({ ...selection, member, link: undefined })} />;
  }
  const openTie = (group: MediumGroup) => onSelect({ kind: "medium", key: mediumKey(group) });
  if (openMedium && selection?.kind === "medium") {
    return <MediumDetail member={selectedMember(selection, openMedium)} onMember={member => onSelect({ ...selection, member })} links={links} group={openMedium} units={units} names={names} dev={dev} />;
  }
  if (openWallet) {
    return <WalletDetail links={links} holder={openWallet} rank={links.holders.indexOf(openWallet) + 1} units={units}
      names={names} dev={dev} onOpenTie={openTie} />;
  }
  const ties = hasTies(links);
  if (links.clusters.length === 0 && !ties) {
    // Nothing linked: the wallets themselves, largest first, so the side reads at once and the keyboard has a way in.
    if (ranked.length === 0) return <EmptyState icon={<MapIcon />} title="No holders yet" />;
    return <HolderRows liveSupply={links.liveSupply} ranked={ranked} all={allHolders} onAll={onAllHolders} names={names} dev={dev} returnTo={returnTo}
      onOpen={(holder) => onSelect({ kind: "wallet", address: holder.address })} />;
  }
  const groups = <ClusterRows links={links} series={series} fresh={fresh} returnTo={returnTo}
    onOpen={(cluster) => onSelect({ kind: "cluster", anchor: cluster.members[0]! })} />;
  return <div className={styles.lists}>
    {links.clusters.length > 0 && groups}
    {ties && <MediumRows links={links} dev={dev} all={allTies} onAll={onAllTies} returnTo={returnTie} onOpen={openTie} />}
  </div>;
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** What the side has open, found again in each refresh, and which list and note it shows. */
function selectedMember(selection: LinkedSelection, group: MediumGroup | HolderCluster | null) {
  if (!selection || selection.kind === "wallet") return;
  return selection.member && group?.members.includes(selection.member) ? selection.member : undefined;
}

function opened(selection: LinkedSelection, shown: CoinLinks, placed: Placed) {
  // Cluster ids are per answer, so an open group is held by one of its wallets.
  const anchor = selection?.kind === "cluster" ? selection.anchor : null;
  const address = selection?.kind === "wallet" ? selection.address : null;
  // A weaker tie is held by its relation, wallet and members; a refresh that changes them closes it.
  const openMedium = selection?.kind === "medium" ? sortedMedium(shown).find((group) => mediumKey(group) === selection.key) ?? null : null;
  const openCluster = anchor === null ? null : shown.clusters.find((cluster) => cluster.members.includes(anchor)) ?? null;
  const openWallet = address && placed.nodes.some(node => node.address === address)
    ? shown.holders.find(holder => holder.address === address) ?? null : null;
  const nothingOpen = openCluster === null && openMedium === null && openWallet === null;
  // Nothing linked still lists the wallets; the side is empty only when there are none to list.
  const empty = nothingOpen && shown.clusters.length === 0 && !hasTies(shown) && placed.nodes.length === 0;
  return { anchor, openCluster, openMedium, openWallet, empty };
}

/** Scrolls the side into view only where it sits under the map (phones); beside it, the page stays put. */
function revealSide(side: HTMLDivElement | null, mapColumn: HTMLDivElement | null) {
  if (side === null) return;
  const below = side.getBoundingClientRect().top >= (mapColumn?.getBoundingClientRect().bottom ?? Infinity) - 1;
  if (below) side.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
}

function revealMap(column: HTMLDivElement | null) {
  if (!column) return;
  const box = column.getBoundingClientRect();
  if (box.top >= 0 && box.top < window.innerHeight - 80) return;
  column.parentElement?.scrollIntoView({ block: "start", behavior: reducedMotion() ? "instant" : "smooth" });
}

/** The side's selection and how it returns: the row that takes focus back. */
function useLinkedSelection(shown: CoinLinks, placed: Placed, side: RefObject<HTMLDivElement | null>, mapColumn: RefObject<HTMLDivElement | null>) {
  const [selection, setSelection] = useState<LinkedSelection>(null);
  const [allTies, setAllTies] = useState(false);
  const [allHolders, setAllHolders] = useState(false);
  const [returnTie, setReturnTie] = useState<string | null>(null);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  // Focus follows a detail the keyboard opened (from a group row); a click on the map leaves it be.
  const [focusBack, setFocusBack] = useState(false);
  const open = opened(selection, shown, placed);
  const listScroll = useRef(0);
  const choose = (next: LinkedSelection) => {
    if (!selection) listScroll.current = side.current?.scrollTop ?? 0;
    // Drawn at once (React's way to scroll to what a change renders), so the detail can scroll into view.
    flushSync(() => {
      const withinDetail = (next?.kind === "cluster" && open.openCluster) || (next?.kind === "medium" && open.openMedium);
      setFocusBack(!withinDetail && Boolean(side.current?.contains(document.activeElement) || mapColumn.current?.contains(document.activeElement)));
      // A new choice is the reader's own move: no list row should take focus back for an older one.
      setReturnTo(null);
      setReturnTie(null);
      setSelection(next);
    });
    if (next?.kind === "wallet" && shown.holders.find(h => h.address === next.address)?.service) {
      revealSide(side.current, mapColumn.current);
    } else if (next) revealMap(mapColumn.current);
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
      // A tie opened from a wallet may sit past the first eight: show them all so its row can take focus.
      if (sortedMedium(shown).findIndex((group) => mediumKey(group) === tie) >= MEDIUM_SHOWN) setAllTies(true);
    }
    flushSync(() => setSelection(null));
    side.current?.scrollTo({ top: listScroll.current, behavior: "instant" });
  };
  return { ...open, selection, allTies, setAllTies, allHolders, setAllHolders, returnTo, returnTie, focusBack, choose, back };
}

/** The whole view: headline, map and groups. */
export function LinkedHolders({ links, units, updatedAt = null, names = NO_NAMES, dev = null }: Readonly<{
  links: CoinLinks; units: LinkedUnits; updatedAt?: number | null;
  /** SuiNS names the screen resolved for linked wallets and the dev; others show a short address. */
  names?: ReadonlyMap<string, string>;
  /** The coin's creator, ringed on the map and tagged DEV. */
  dev?: string | null;
}>) {
  const displayed = useMemo(() => withMapSupply(links, units.circulating), [links, units.circulating]);
  const { view: { shown, fresh, placed }, onBusy } = useLinkedView(displayed);
  const series = useMemo(() => seriesByCluster(shown), [shown]);
  const ranked = useMemo(() => rankedHolders(shown, placed), [shown, placed]);
  const transform = useRef<ZoomTransform>(zoomIdentity);
  const side = useRef<HTMLDivElement>(null);
  const mapColumn = useRef<HTMLDivElement>(null);
  const { selection, openCluster, openMedium, openWallet, allTies, setAllTies, allHolders, setAllHolders, returnTo, returnTie,
    focusBack, choose, back, empty } = useLinkedSelection(shown, placed, side, mapColumn);

  const focus = useMemo(() => {
    const pair = openMedium;
    if (pair) {
      const link = directReceipt(pair, shown);
      return link ? { cluster: pair, units, link } : null;
    }
    if (!openCluster || selection?.kind !== "cluster") return null;
    const evidence = groupEvidence(shown, openCluster);
    const member = selectedMember(selection, openCluster);
    const link = evidence.find(item => linkKey(item) === selection.link) ?? evidence.find(item => memberDirection(item, member));
    return { cluster: openCluster, link, units };
  }, [openCluster, openMedium, selection, shown, units]);

  const group = openCluster ?? openMedium;
  const settings = useLayers(shown, group, openWallet);
  if (settings.expanded) return <ReadTime value={updatedAt}><div className={styles.frame}>
    <TrailView key={settings.scope} links={shown} units={units} names={names} dev={dev} group={group}
      back={back} focusBack={focusBack} color={openCluster ? series.get(openCluster.id) : undefined}
      {...settings} mapColumn={mapColumn} side={side} />
  </div></ReadTime>;

  return <ReadTime value={updatedAt}><div className={styles.frame}><div className={styles.view}>
    <Headline links={shown} updatedAt={updatedAt}>
      {openCluster || openMedium || openWallet ? <BackButton label="Map" focus={focusBack} onBack={back} /> : null}
    </Headline>
    <WalletRoles value={detailRoles(shown, settings, dev)}>
    <div ref={mapColumn} className={styles.mapColumn}>
      <BubbleMap transform={transform} key={focus ? focus.cluster.members[0] : "overview"} links={shown} placed={placed} series={series} names={names} dev={dev} fresh={fresh} onBusy={onBusy}
        focus={focus} selectedWallet={openWallet?.address ?? selectedMember(selection, openCluster ?? openMedium) ?? null}
        selectedMembers={openMedium ? new Set(openMedium.members) : null} onSelect={choose} />
      <Omitted count={shown.linksOmitted} one="link" many="links" />
    </div>
    <div ref={side} className={styles.side} data-empty={empty ? "" : undefined}>
      <SidePanel links={shown} ranked={ranked} allHolders={allHolders} onAllHolders={() => setAllHolders(true)} series={series} units={units} names={names} dev={dev} fresh={fresh} selection={selection} openCluster={openCluster}
        openMedium={openMedium} openWallet={openWallet} returnTo={returnTo} returnTie={returnTie}
        allTies={allTies} onAllTies={() => setAllTies(true)}
        onSelect={choose} />
    </div>
    </WalletRoles>
  </div></div></ReadTime>;
}

function detailRoles(links: CoinLinks, settings: ReturnType<typeof useLayers>, dev: string | null) {
  if (settings.overview) return NO_ROLES;
  const roles = walletRoles(walletTrail(links, settings.roots, WALLET_LAYERS), dev);
  // A receipt can name the developer even when they are outside the visible layers.
  if (dev) roles.set(dev, devRole);
  return roles;
}

function layerScope(group: HolderCluster | MediumGroup | null, wallet: LinkedHolder | null) {
  return group ? "group/" + group.members.slice().sort().join("/") : wallet?.address ?? "global";
}

function useLayers(shown: CoinLinks, group: HolderCluster | MediumGroup | null, openWallet: LinkedHolder | null) {
  const scope = layerScope(group, openWallet);
  const key = shown.coin + ":" + scope;
  const [depths, setDepths] = useState<Record<string, Layers>>({});
  const expanded = Boolean(group || openWallet) && !openWallet?.service && shown.holders.length > 0;
  const roots = group?.members ?? (openWallet ? [openWallet.address] : []);
  const layers = depths[key] ?? DEFAULT_LAYERS;
  const change = (next: Layers) => setDepths({ ...depths, [key]: next });
  return { wallet: openWallet?.address, scope: key, overview: scope === "global", expanded, layers, roots, change };
}

function arrowAmount(row: Flow, units: LinkedUnits, links: CoinLinks) {
  const coin = assetInfo(row.coinType, units, links);
  const number = coin?.decimals == null ? null : atomsValue(row.amount, coin.decimals);
  if (!coin?.symbol || number === null) return coin?.symbol?.slice(0, 9) ?? "Payment";
  const label = smallQty(number) + " " + coin.symbol;
  return label.length <= 10 ? label : coin.symbol.slice(0, 9);
}

type TrailProps = Omit<GroupProps, "member" | "onMember"> & Readonly<{
  wallet?: string; group: HolderCluster | MediumGroup | null; roots: readonly string[];
  layers: Layers; change: (next: Layers) => void;
  back: () => void; focusBack: boolean; color?: string;
  mapColumn: RefObject<HTMLDivElement | null>; side: RefObject<HTMLDivElement | null>;
}>;

function useTrailHistory({ wallet, side, mapColumn }: Pick<TrailProps, "wallet" | "side" | "mapColumn">) {
  const [picked, pick] = useState<string>();
  const [path, setPath] = useState<{ address: string; all: boolean; scroll: number; rows: number }[]>([]);
  const [initialRows, setInitialRows] = useState(40);
  const [all, setAll] = useState(false);
  const step = path.at(-1);
  const center = step?.address ?? wallet;
  const focus = (address?: string) => {
    if (address && address === center) return pick(address === picked ? undefined : address);
    const list = () => side.current?.querySelector<HTMLElement>("[data-trail-scroll]");
    const panel = list();
    const scroll = panel?.scrollTop ?? 0;
    const rows = Math.max(40, panel?.querySelectorAll("li").length ?? 0);
    flushSync(() => {
      pick(undefined);
      setAll(!address && Boolean(step?.all));
      setInitialRows(address ? 40 : step?.rows ?? 40);
      setPath(address ? [...path, { address, all, scroll, rows }] : path.slice(0, -1));
    });
    if (!address && step) list()?.scrollTo({ top: step.scroll, behavior: "instant" });
    revealMap(mapColumn.current);
  };
  const filter = (value: string) => {
    pick(undefined);
    setInitialRows(40);
    setAll(value === "all");
  };
  return { picked, pick, center, all, filter, initialRows, focus, step, previous: step ? path.at(-2)?.address ?? wallet : undefined };
}

function TrailView(props: TrailProps) {
  const { links, units, names, dev, group, roots, layers, change, mapColumn, side } = props;
  const { picked, pick, center, all, filter, initialRows, focus, step, previous } = useTrailHistory(props);
  const active = center ? WALLET_LAYERS : layers;
  const view = useWalletTrail(links, center ? [center] : roots, active, units.mainnet === true);
  const filtered = center && !all ? keyWallets(view, dev) : view;
  const shown = { ...view, ...flowOrder({ ...filtered, tiers: view.tiers }) };
  const roles = walletRoles(view, dev);
  const member = picked && view.tiers.has(picked) ? picked : undefined;
  const navigation = step
    ? { label: previous ? walletLabel(previous, dev) : groupName(links, group), focus: true, onBack: () => focus() }
    : { label: "Map", focus: props.focusBack, onBack: props.back };
  return <div className={styles.view}>
    <div className={styles.trailHead}>
      <BackButton key={center ?? "group"} {...navigation} />
      <TrailShare view={view} links={links} units={units} center={center} group={group} dev={dev} color={props.color} />
    </div>
    <div ref={mapColumn} className={styles.mapColumn}>
      <div className={styles.diagram}>
        <WalletTiers key={String(center) + all} previous={previous} view={shown} links={links} roles={roles} selected={member} select={focus} amount={row => arrowAmount(row, units, links)} />
        {center ? <Seg size="lg" tight aria-label="Wallet filter" value={all ? "all" : "key"} onValueChange={filter}
          items={[{ value: "key", label: "Key wallets" }, { value: "all", label: "All wallets · " + view.members.length }]} />
          : <LayerControls layers={active} change={next => { pick(undefined); change(next); }} />}
      </div>
    </div>
    <div ref={side} className={styles.side} data-trail="">
      <WalletRoles value={roles}><TrailDetail key={String(center) + all} totals={view} initialRows={initialRows} layers={active} links={links} units={units} names={names} dev={dev} member={member} onMember={pick}
        view={shown} focus={focus} center={center} group={group} /></WalletRoles>
    </div>
  </div>;
}

function walletLabel(address: string, dev: string | null) {
  return address === dev ? "DEV" : holderAddress(address);
}

function groupName(links: CoinLinks, group: TrailProps["group"]) {
  if (!group) return "Map";
  return "relation" in group ? tieLabel(group) : "Group " + (links.clusters.indexOf(group) + 1);
}

type ActiveTrail = ReturnType<typeof useWalletTrail>;

function TrailStatus({ view, layers, service }: Readonly<{ view: ActiveTrail; layers: Layers; service: boolean }>) {
  if (!view.failed && (view.loading || view.checking))
    return <PendingStatus label={view.loading ? "Checking payments" : "Checking balances"} />;
  const summary = trailSummary(view, layers, service);
  if (!summary && !view.retry) return null;
  return <div className={styles.trailStatus}>
    <span role="status">{summary}</span>
    {view.retry && <KitButton size="sm" variant="line" onClick={view.retry}>Retry</KitButton>}
  </div>;
}

function trailSummary(view: ActiveTrail, layers: Layers, service: boolean) {
  if (view.failed) return "Some payments unavailable";
  if (view.missing) return countWords(view.missing, "balance unavailable", "balances unavailable");
  if (service) return "Service funding · See transfers";
  const funded = view.rows.some(row => row.kind === "funded" || row.firstFunding !== undefined);
  if (layers.funding !== "0" && !funded) return "First funder unverified";
  return view.rows.length ? "" : "No links found";
}

type DetailProps = GroupProps & Readonly<{
  view: ActiveTrail; focus: (address?: string) => void; center?: string; group: TrailProps["group"]; layers: Layers;
}>;

function TrailDetail(props: DetailProps & { totals: ActiveTrail; initialRows: number }) {
  const { links, units, names, dev, member, onMember, view, layers } = props;
  const [tab, setTab] = useState<"wallets" | "transfers">("wallets");
  const transfers = member !== undefined || tab === "transfers";
  const service = outsideFunding(links, view.members).find(row => row.service && view.tiers.get(row.to) === 0);
  const extra = props.center ? service?.holder : undefined;
  return <div className={styles.detail}>
    <SegTabs size="lg" aria-label="Map details" value={transfers ? "transfers" : "wallets"}
      onValueChange={value => { onMember(undefined); setTab(value); }}
      items={[{ value: "wallets", label: "Wallets · " + view.members.length },
        { value: "transfers", label: member ? "Wallet activity" : "Transfers · " + (view.rows.length + Number(Boolean(extra))) }]} />
    <div data-trail-scroll="" className={styles.trailScroll} hidden={transfers} role="region" aria-label="Wallet balances" tabIndex={0}>
      <Balances links={links} group={view} trail={view} initialRows={props.initialRows} units={units} names={names} dev={dev} member={member} onMember={address => address ? props.focus(address) : onMember(undefined)} />
    </div>
    {transfers && <TrailTransfers key={member ?? "all"} {...props} extra={extra} />}
    <TrailStatus view={props.totals} layers={layers} service={Boolean(service)} />
  </div>;
}

function TrailTransfers({ view, group, member, center, focus, names, dev, units, links, onMember, extra }: DetailProps & { extra?: LinkedHolder }) {
  const [limit, setLimit] = useState(40);
  const visible = view.rows.filter(row => memberDirection(row, member));
  const via = missingProofs(group, view, member, center);
  const more = visible.length > limit;
  const end = useEndReached(more ? () => setLimit(n => n + 40) : null, limit, 200, "[data-trail-scroll]");
  return <section data-trail-scroll="" className={styles.trailScroll} aria-label="Recent transfers" tabIndex={0}>
    <div className={styles.part}>
      {member && <div className={styles.detailHead}>
        <KitButton size="sm" variant="line" onClick={() => onMember(undefined)}><PreviousIcon />{names.get(member) ?? holderAddress(member)}</KitButton>
        {member !== center && <KitButton size="sm" variant="line" onClick={() => focus(member)}>Trace wallet</KitButton>}
      </div>}
      <TransferContext group={center ? null : group} names={names} dev={dev} units={units} links={links} extra={extra}
        empty={!visible.length && !via.length} loading={view.loading} partial={view.partial} />
      <ul className={styles.evidence} aria-label="Connection evidence">
        {legKeys(via).map(({ leg, key }) => <LegItem key={key} member={member} leg={leg} units={units} links={links} names={names} dev={dev} />)}
        {visible.slice(0, limit).map(row => <EvidenceItem key={flowKey(row)} link={row} units={units} links={links} names={names} dev={dev}
          direction={member && row.kind !== "funded" ? memberDirection(row, member) : null} on={false} />)}
      </ul>
      {more && <div ref={end} className={styles.listEnd} aria-hidden="true" />}
      {group && !center ? <Incoming links={links} group={{ ...group, members: view.members }} units={units} names={names} dev={dev} member={member} /> : null}
    </div>
  </section>;
}

function TransferContext({ group, names, dev, units, links, extra, empty, loading, partial }: Pick<DetailProps, "group" | "names" | "dev" | "units" | "links"> & {
  extra?: LinkedHolder; empty: boolean; loading: boolean; partial: boolean;
}) {
  if (extra) return <FunderLine holder={extra} units={units} links={links} names={names} dev={dev} member />;
  if (group && "relation" in group && !["one_way_transfer", "unvalued_transfer"].includes(group.relation)) {
    return <p className={styles.relation}>{relationSentence(group, names, dev, null)}</p>;
  }
  if (!empty) return null;
  if (loading) return <p className={styles.note}><SkeletonText>0x0000…0000 → 0x0000…0000</SkeletonText></p>;
  return <p className={styles.note}>{partial ? "Transfer history incomplete" : "No transfers found"}</p>;
}

function missingProofs(group: TrailProps["group"], view: ActiveTrail, member?: string, center?: string) {
  if (center || !group || !("proofs" in group)) return [];
  return group.proofs.filter(leg => (!member || leg.from === member || leg.to === member)
    && (!view.tiers.has(leg.from) || !view.tiers.has(leg.to)));
}

function totalLabel(view: ActiveTrail) {
  return view.partial ? "Total so far" : "All wallets";
}

function TrailShare({ links, units, view, center, group, dev, color }: Pick<TrailProps, "links" | "units" | "group" | "dev" | "color"> & {
  view: ActiveTrail; center?: string;
}) {
  const primary = primaryHoldings(view, Boolean(group && !center));
  const title = center
    ? <bdi className={center === dev ? tones.developer : tones.focus}>{walletLabel(center, dev)}</bdi>
    : <span className={styles.groupName}>{color && <span className={styles.swatch} data-series={color} />}
      {primary.strong ? "Strong links" : groupName(links, group)}</span>;
  const combinedLabel = totalLabel(view);
  return <div className={styles.trailShare}>
    <Holding label={title} pending={view.checking} value={primary.balance} links={links} units={units} />
    <Holding label={combinedLabel} pending={view.checking} value={view.balances.size ? view.balance : undefined} links={links} units={units} />
  </div>;
}

function Holding({ label, value, links, units, pending }: Pick<TrailProps, "links" | "units"> & { label: ReactNode; value?: bigint; pending: boolean }) {
  const number = value === undefined || units.decimals === null ? null : atomsValue(value, units.decimals);
  const tokens = number !== null && number >= 1 && number < 1_000_000
    ? number.toLocaleString("en-US", { maximumFractionDigits: 2 }) : value === undefined ? null : balanceText(value, units);
  return <div>
    <span>{label}</span>
    <b>{value === undefined && pending ? <SkeletonText>0.00%</SkeletonText> : value === undefined ? NO_VALUE : supplyShare(value, links.liveSupply)}</b>
    <span>{tokens === null ? (pending ? <SkeletonLine label="Checking balance" /> : "Unavailable") : tokens + " " + (units.symbol ?? "tokens")}</span>
  </div>;
}
