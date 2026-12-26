"use client";

import clsx from "clsx";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useId, type RefObject } from "react";
import type { ZoomTransform } from "d3-zoom";
import type { CoinLinks, HolderLink, LinkedHolder, MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";
import { atomsValue } from "@blast/core/web/format.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { frameOf, HEIGHT, layoutBubbles, type Bubble, type BubbleLayout, type Frame, type Shape } from "./bubble-layout.ts";
import { holderAddress } from "./holder-address.ts";
import { heldText, keptShare, linkedHeadline, mediumKey, type LinkedUnits } from "./linked-holders.ts";
import { Back, Bodies, Ring } from "./MapRing.tsx";
import { seriesTone } from "./map-series.ts";
import { BubbleLabel, MapStage } from "./MapStage.tsx";
import { linkKey, narrowed, type MapFilter, type ShownLinks } from "./map-view.ts";
import { SERVICE_LABELS } from "./service-wallets.ts";
import { useBubbleDrag } from "./use-bubble-drag.ts";
import { sharedWallet } from "./wallet-layers.ts";
import styles from "./BubbleMap.module.css";

/**
 * The wallet map: one bubble a wallet, its area what it holds. The wallets of a group stand together on ground of
 * their own colour, and a dotted line runs from whoever paid to whoever received.
 *
 * It is a picture. The list beside it is the keyboard and screen-reader path to every wallet on it.
 */

export type MapNode = Bubble & Readonly<{ address: string; cluster: number | null }>;
type Edge = Readonly<{ key: string; kind: HolderLink["kind"]; paidBack: boolean; cluster: number; source: MapNode; target: MapNode }>;
/** The drawn wallets and links. */
export type Placed = Readonly<{ nodes: readonly MapNode[]; edges: readonly Edge[]; layout: BubbleLayout; shape: Shape }>;

/** An unlinked wallet under one basis point (0.01%) is too small to draw... */
const DUST_BPS = 1n;
/** ...unless leaving them out would leave fewer bubbles than this. */
const MIN_DRAWN = 3;

/** The wallets the map draws. Linked and tied wallets always are, dust or not: the link is the finding. */
function drawnHolders(links: CoinLinks): readonly LinkedHolder[] {
  const tied = new Set(links.mediumGroups.flatMap(({ members }) => members));
  const visible = links.holders.filter(({ address, cluster, shareBps }) => cluster !== null || links.liveSupply === 0n || shareBps >= DUST_BPS || tied.has(address));
  return links.clusters.length > 0 || visible.length >= MIN_DRAWN ? visible : links.holders;
}

/** Lays an answer out, from where an earlier one left each wallet. */
export function placeHolders(links: CoinLinks, shape: Shape, previous: Placed | null): Placed {
  const holders = drawnHolders(links);
  const tied = new Set(links.mediumGroups.flatMap(({ members }) => members));
  // Cluster ids are positions in one answer, so a group is known by who is in it.
  const groups = new Map(links.clusters.map(({ id, members }) => [id, [...members].sort().join(",")]));
  const layout = layoutBubbles(holders.map(({ address, balance, cluster }) => ({
    id: address, size: Math.max(atomsValue(balance, 0) ?? 0, 1), group: cluster === null ? undefined : groups.get(cluster), tied: cluster !== null || tied.has(address),
  })), frameOf(shape), previous?.layout ?? null);
  const nodes = holders.map(({ address, cluster }): MapNode => ({ ...layout.bubbles.get(address)!, address, cluster }));
  const byAddress = new Map(nodes.map((node) => [node.address, node]));
  const paid = new Set(links.links.map(({ from, to }) => `${from}>${to}`));
  const edges = links.links.flatMap((link): Edge[] => {
    const source = byAddress.get(link.from);
    const target = byAddress.get(link.to);
    return source && target && source.cluster !== null ? [{ key: linkKey(link), kind: link.kind, paidBack: paid.has(`${link.to}>${link.from}`), cluster: source.cluster, source, target }] : [];
  });
  return { nodes, edges, layout, shape };
}

type Place = Pick<Bubble, "x" | "y" | "r">;

/** A line from edge to edge of the two bubbles, so the arrowhead lands on the receiver's rim. */
function segment(a: Place, b: Place) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  // Overlapping rims during a pull would turn the arrow backwards.
  if (length <= a.r + b.r + 0.6) return null;
  const ux = dx / length;
  const uy = dy / length;
  return { x1: a.x + ux * (a.r + .3), y1: a.y + uy * (a.r + .3), x2: b.x - ux * (b.r + 0.6), y2: b.y - uy * (b.r + 0.6) };
}

/** How far a payment's path bows. */
const BOW = 1.4;
/** How far each of two payments between the same wallets stands off the middle, so both arrows show. */
const LANE = .75;
const ARROW = 1.5;

/** A payment's path from rim to rim, and the arrowhead on the rim of whoever received. */
function flowPath({ source, target, paidBack }: Edge) {
  const line = segment(source, target);
  if (!line) return null;
  const length = Math.hypot(line.x2 - line.x1, line.y2 - line.y1) || 1;
  const aside = paidBack ? LANE / length : 0;
  const [sx, sy] = [-(line.y2 - line.y1) * aside, (line.x2 - line.x1) * aside];
  const [x1, y1, x2, y2] = [line.x1 + sx, line.y1 + sy, line.x2 + sx, line.y2 + sy];
  const bow = paidBack ? 0 : Math.min(BOW, length * .16);
  const x = (x1 + x2) / 2 - ((y2 - y1) / length) * bow;
  const y = (y1 + y2) / 2 + ((x2 - x1) / length) * bow;
  const last = Math.hypot(x2 - x, y2 - y) || 1;
  const [ux, uy] = [(x2 - x) / last, (y2 - y) / last];
  const [bx, by] = [x2 - ux * ARROW, y2 - uy * ARROW];
  const half = ARROW * .45;
  return { line: `M${x1} ${y1}Q${x} ${y} ${bx} ${by}`, head: `M${x2} ${y2}L${bx - uy * half} ${by + ux * half}L${bx + uy * half} ${by - ux * half}Z` };
}

/** From 5% of the supply one wallet alone moves the price, so it reads as loud as a group. */
const LARGE_BPS = 500n;

/** Where each coloured group's share sits: over its topmost wallet or under its lowest one, whichever covers less. */
type GroupLabel = Readonly<{ anchor: string; cluster: number; share: string; x: number; y: number; below: boolean }>;
/** About how much of the map the tag takes on a phone, where it takes the most. */
const TAG = { width: 13, height: 6 };

/** What a tag centred on `x`, from `top` down, would cover: wallets, or worse, another group's tag. */
function covered(nodes: readonly MapNode[], tags: readonly GroupLabel[], x: number, top: number) {
  if (top < 0 || top + TAG.height > HEIGHT) return Infinity;
  const wallets = nodes.filter(node => Math.hypot(Math.max(0, Math.abs(node.x - x) - TAG.width / 2), Math.max(0, top - node.y, node.y - top - TAG.height)) < node.r).length;
  const others = tags.filter(tag => Math.abs(tag.x - x) < TAG.width && Math.abs((tag.below ? tag.y + 1 : tag.y - 1 - TAG.height) - top) < TAG.height).length;
  return wallets + 10 * others;
}

/** One wallet of a group already says its own share. A group's is worth a label when it is more than that. */
function groupLabels(links: CoinLinks, units: LinkedUnits, nodes: readonly MapNode[], series: ReadonlyMap<number, string>): GroupLabel[] {
  const byAddress = new Map(nodes.map((node) => [node.address, node]));
  const tags: GroupLabel[] = [];
  for (const cluster of links.clusters) {
    const hue = series.get(cluster.id);
    if (hue === undefined || hue === "rest") continue;
    const members = cluster.members.flatMap((address) => byAddress.get(address) ?? []);
    if (!members.length) continue;
    const top = members.reduce((high, node) => (node.y - node.r < high.y - high.r ? node : high));
    const low = members.reduce((deep, node) => (node.y + node.r > deep.y + deep.r ? node : deep));
    const below = covered(nodes, tags, low.x, low.y + low.r + 1) < covered(nodes, tags, top.x, top.y - top.r - 1 - TAG.height);
    const at = below ? low : top;
    tags.push({ anchor: cluster.members[0]!, cluster: cluster.id, share: heldText(cluster.balance, links, units), x: at.x, y: at.y + (below ? at.r : -at.r), below });
  }
  return tags;
}

const middle = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** The free spot nearest to `at`, so a small mark never lands on a bubble. */
function freeSpot(at: { x: number; y: number }, r: number, taken: readonly Place[]) {
  for (let step = 0; step < 160; step++) {
    const reach = 1.25 * Math.sqrt(step);
    const spot = { x: at.x + reach * Math.cos(step * 2.4), y: at.y + reach * Math.sin(step * 2.4) };
    if (taken.every(node => Math.hypot(spot.x - node.x, spot.y - node.y) > node.r + r + .5)) return spot;
  }
  return at;
}

type Hub = Place & Readonly<{ address: string }>;

/** The wallet a tie runs through, between the ones it ties, when it is not on the map itself. */
function between(group: MediumGroup, drawn: readonly MapNode[], taken: readonly Place[]): Hub | null {
  const wallet = sharedWallet(group);
  if (!wallet || drawn.length < 2) return null;
  const centre = { x: middle(drawn.map(node => node.x)), y: middle(drawn.map(node => node.y)) };
  return { address: wallet.address, r: 1.1, ...freeSpot(centre, 1.1, taken) };
}

/** The other ties as thin broken lines. A tie that runs through a wallet outside the top holders draws
 * that wallet between them: it may hold nothing now, and it is what ties them. Only the payments the filters keep are drawn. */
function tieShapes(ties: readonly MediumGroup[], legs: ShownLinks["legs"], nodes: readonly MapNode[]) {
  const byAddress = new Map(nodes.map(node => [node.address, node]));
  const lines = new Map<string, Readonly<{ tie: string; line: NonNullable<ReturnType<typeof segment>> }>>();
  const shared: Readonly<{ tie: string; node: Hub }>[] = [];
  for (const group of ties) {
    const tie = mediumKey(group);
    const drawn = group.members.flatMap(address => byAddress.get(address) ?? []);
    const hub = between(group, drawn, [...nodes, ...shared.map(other => other.node)]);
    if (hub) shared.push({ tie, node: hub });
    const at = (address: string) => byAddress.get(address) ?? (address === hub?.address ? hub : undefined);
    for (const { from, to } of group.proofs.filter(leg => legs.has(leg))) {
      const source = at(from);
      const target = at(to);
      const key = [tie, from, to].join("|");
      const line = source && target && !lines.has(key) ? segment(source, target) : null;
      if (line) lines.set(key, { tie, line });
    }
  }
  return { lines, shared };
}

/** What the reader has open: a group (by one of its wallets), another tie (by `mediumKey`) or one wallet. */
export type LinkedSelection =
  | Readonly<{ kind: "cluster"; anchor: string }>
  | Readonly<{ kind: "medium"; key: string }>
  | Readonly<{ kind: "wallet"; address: string }>
  | null;

/** What lights up on the map: a group, one wallet, or nothing. */
export type Lit = Readonly<{ cluster: number } | { address: string }> | null;

/** Lights one group or wallet and dims the rest, straight in the page: pointing at two hundred bubbles renders none of them. */
export function light(map: SVGSVGElement | null, lit: Lit) {
  if (!map) return;
  for (const element of map.querySelectorAll("[data-lit]")) element.removeAttribute("data-lit");
  const found = !lit ? [] : [...map.querySelectorAll("cluster" in lit ? `[data-cluster="${lit.cluster}"]` : `[data-id="${CSS.escape(lit.address)}"]`)];
  for (const element of found) element.setAttribute("data-lit", "");
  map.toggleAttribute("data-focus", found.length > 0);
}

type WalletProps = Readonly<{
  x: number; y: number; r: number; index: number; address: string; cluster: number | null; defs: string; share: string;
  name?: string; hue: string; kept?: number | null;
  dim: boolean; selected: boolean; dev: boolean; service: boolean; large: boolean; joined: boolean;
}>;

/** One wallet. It takes plain values, so a refresh or a pull redraws only the bubbles it changed. */
const Wallet = memo(function Wallet({ x, y, r, index, address, cluster, defs, share, name, hue, kept, dim, selected, dev, service, large, joined }: WalletProps) {
  return <g className={clsx(styles.node, seriesTone)} transform={`translate(${x} ${y})`} data-series={hue} data-cluster={cluster ?? undefined} data-id={address} data-dim={dim || undefined}>
    <Back r={r} />
    <circle r={r} data-wallet="" data-index={index} className={styles.bubble} fill={service ? undefined : `url(#${defs}-${hue === "none" && large ? "large" : hue})`}
      data-selected={selected || undefined} data-dev={dev || undefined} data-service={service || undefined} data-new={joined || undefined} />
    {cluster === null ? null : <Ring x={0} y={0} r={r} kept={kept} />}
    <BubbleLabel r={r} share={share} name={name} />
  </g>;
});

/** The ground a group stands on: every wallet and the way between them, in one shape. */
function Ground({ members, hue, cluster }: Readonly<{ members: readonly MapNode[]; hue: string; cluster: number }>) {
  const [hub] = members;
  if (!hub) return null;
  return <g className={clsx(styles.ground, seriesTone)} data-series={hue} data-cluster={cluster}>
    {members.slice(1).map((node) => <line key={node.address} x1={hub.x} y1={hub.y} x2={node.x} y2={node.y} />)}
    {members.map((node) => <circle key={node.address} cx={node.x} cy={node.y} r={node.r + 1.5} />)}
  </g>;
}

/** Who the pointer is on. It stays in the page while nobody is: adding an element there restyles the whole map. */
function Tip({ pointed, at, links, units, name, dev, ref }: Readonly<{
  pointed?: Readonly<{ holder: LinkedHolder; rank: number }>; at?: Place; links: CoinLinks; units: LinkedUnits; name?: string; dev: boolean; ref: RefObject<HTMLDivElement | null>;
}>) {
  const holder = pointed?.holder;
  return <div ref={ref} className={styles.tip} data-x={at?.x ?? 0} data-y={at ? at.y - at.r : 0} data-shown={Boolean(holder && at) || undefined} aria-hidden="true">
    <span className={styles.tipRank}>#{pointed?.rank}</span>
    <span className={name ? undefined : styles.mono}>{name ?? (holder && holderAddress(holder.address))}</span>
    <span className={styles.badge} data-dev={dev || undefined}>{dev ? "DEV" : holder?.service ? SERVICE_LABELS[holder.service.kind] : ""}</span>
    <b>{holder ? heldText(holder.balance, links, units) : ""}</b>
  </div>;
}

/** Moves the tags and the tip to their bubbles. They are HTML at their own size, whatever the zoom. */
function follow([over, tip]: readonly [HTMLElement | null, HTMLElement | null], { width, height }: Frame, at: ZoomTransform, pixels: number) {
  for (const element of [...over?.children ?? [], tip] as (HTMLElement | null)[]) {
    if (!element) continue;
    const [x, y] = at.apply([Number(element.dataset.x), Number(element.dataset.y)]);
    const top = element.hasAttribute("data-dev-tag") ? y + Number(element.dataset.r) * at.k : y;
    element.style.translate = `${x * pixels}px ${top * pixels}px`;
    element.inert = x < 0 || x > width || y < 0 || y > height;
  }
}

export function BubbleMap({ links, units, transform, placed, series, names, dev, listed, filter, selected, joined, linked, onSelect, onBusy, svg }: Readonly<{
  transform: RefObject<ZoomTransform>; links: CoinLinks; units: LinkedUnits; placed: Placed; series: ReadonlyMap<number, string>;
  names: ReadonlyMap<string, string>; dev: string | null;
  /** The groups, ties and payments the filters keep: the rest dims or is not drawn. */
  listed: ShownLinks; filter: MapFilter;
  /** An open service wallet. */
  selected: string | null;
  /** Wallets and links the last refresh added to a group. */
  joined: ReadonlySet<string>; linked: ReadonlySet<string>;
  onSelect: (selection: LinkedSelection) => void;
  /** True while the pointer rests on a bubble or holds the map: refreshes wait until it lets go. */
  onBusy: (busy: boolean) => void;
  svg: RefObject<SVGSVGElement | null>;
}>) {
  const { width, height } = placed.layout.frame;
  const { bubbles: nodes, grip, pulling, onPointerDownCapture } = useBubbleDrag(placed.nodes, width, height);
  const byAddress = useMemo(() => new Map(nodes.map(node => [node.address, node])), [nodes]);
  const edges = useMemo(() => nodes === placed.nodes ? placed.edges
    : placed.edges.map(edge => ({ ...edge, source: byAddress.get(edge.source.address)!, target: byAddress.get(edge.target.address)! })), [nodes, byAddress, placed]);
  // The gradients are per map: the Checks dialog and the Holders tab can both show one.
  const defs = `map-${useId().replace(/[^\w-]/g, "")}`;
  const holders = useMemo(() => new Map(links.holders.map((holder, index) => [holder.address, { holder, rank: index + 1 }])), [links]);
  const kept = useMemo(() => new Map(links.clusters.map((cluster) => [cluster.id, keptShare(cluster.soldBps)])), [links]);
  const over = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<string | null>(null);
  const pointed = hover === null ? undefined : holders.get(hover);
  const spot = hover === null ? undefined : byAddress.get(hover);

  // Busy is a bubble under the pointer or a gesture in progress, tracked apart so one ending does not clear the other.
  const busy = useRef({ hover: false, gesture: false });
  const setBusy = (part: "hover" | "gesture", on: boolean) => {
    busy.current[part] = on;
    onBusy(busy.current.hover || busy.current.gesture);
  };
  // Opening a trail removes the hovered bubble.
  useEffect(() => () => onBusy(false), [onBusy]);

  const point = (address: string | null) => {
    if (address === hover) return;
    setHover(address);
    setBusy("hover", address !== null);
    const cluster = address === null ? null : byAddress.get(address)?.cluster ?? null;
    light(svg.current, cluster === null ? null : { cluster });
  };
  const addressOf = (target: EventTarget) => target instanceof Element && target.closest("[data-wallet]")
    ? target.closest<SVGGElement>("[data-id]")?.dataset.id ?? null : null;

  useLayoutEffect(() => { if (svg.current) follow([over.current, tip.current], { width, height }, transform.current, svg.current.clientWidth / width); }, [hover, svg, transform, width, height]);

  const labels = useMemo(() => groupLabels(links, units, nodes, series), [links, units, nodes, series]);
  const developer = dev === null ? undefined : byAddress.get(dev);
  const lit = useMemo(() => narrowed(filter) ? new Set([...listed.clusters, ...listed.ties].flatMap(group => group.members)) : null, [filter, listed]);
  const dimmed = (address: string) => (selected !== null && address !== selected) || (lit !== null && !lit.has(address));
  // Lines that never join a group stay off a map that has groups, until asked for or a wallet they touch is pointed at.
  const allTies = filter.ties || narrowed(filter) || !links.clusters.length;
  const ties = useMemo(() => tieShapes(allTies ? listed.ties : hover === null ? [] : listed.ties.filter(({ members, via }) => members.includes(hover) || via === hover),
    listed.legs, nodes), [allTies, hover, listed, nodes]);
  const drawn = useMemo(() => ({ nodes, links, labels, hover, names }), [nodes, links, labels, hover, names]);
  const turn = placed.layout.turn;

  return <MapStage frame={placed.layout.frame} shape={placed.shape} label={linkedHeadline(links)} transform={transform} ref={svg} drawn={drawn} className={styles.map}
    onView={(at, pixels) => follow([over.current, tip.current], { width, height }, at, pixels)} onGesture={on => setBusy("gesture", on)} onPointerDownCapture={onPointerDownCapture}
    onPointerOver={event => { if (event.pointerType === "mouse") point(addressOf(event.target)); }} onPointerLeave={() => point(null)}
    onClick={event => {
      const address = addressOf(event.target);
      if (address) onSelect({ kind: "wallet", address });
      else if (event.target === event.currentTarget) onSelect(null);
    }}
    defs={<Bodies id={defs} />}
    over={<>
      <div ref={over} className={styles.over}>
        {labels.map((label) => <BoardAction surface="plain" key={label.anchor} className={clsx(styles.tag, seriesTone)} data-x={label.x} data-y={label.y}
          aria-label={`Show group holding ${label.share}`} data-below={label.below || undefined} data-series={series.get(label.cluster)}
          data-dim={dimmed(label.anchor) || undefined} onClick={() => onSelect({ kind: "cluster", anchor: label.anchor })}>
          {label.share}
        </BoardAction>)}
        {developer ? <BoardAction surface="plain" key="dev" className={styles.tag} data-x={developer.x} data-y={developer.y} data-r={developer.r}
          data-dev-tag="" data-dim={dimmed(developer.address) || undefined} aria-label="Show developer wallet"
          onClick={() => onSelect({ kind: "wallet", address: developer.address })}>DEV</BoardAction> : null}
      </div>
      <Tip ref={tip} pointed={pointed} at={spot} links={links} units={units} dev={hover !== null && hover === dev}
        name={pointed ? pointed.holder.service?.name ?? names.get(pointed.holder.address) : undefined} />
    </>}>
    <g key={turn} className={styles.links} data-pulling={pulling || undefined}>
      {links.clusters.map((cluster) => <Ground key={cluster.members[0]} cluster={cluster.id} hue={series.get(cluster.id) ?? "rest"}
        members={cluster.members.flatMap(address => byAddress.get(address) ?? []).sort((a, b) => b.r - a.r)} />)}
      {[...ties.lines].map(([key, { tie, line }]) => <g key={key} className={styles.edge} onClick={() => onSelect({ kind: "medium", key: tie })}>
        <line {...line} className={styles.hit} />
        <line {...line} className={styles.tie} data-tie="" />
      </g>)}
      {edges.map((edge) => {
        const path = listed.links.has(edge.key) ? flowPath(edge) : null;
        if (!path) return null;
        return <g key={edge.key} className={clsx(styles.edge, seriesTone)} data-series={series.get(edge.cluster) ?? "rest"} data-cluster={edge.cluster} data-new={linked.has(edge.key) || undefined}
          onClick={() => onSelect({ kind: "cluster", anchor: edge.source.address })}>
          <path d={path.line} className={styles.hit} />
          <path d={path.line} className={styles.flow} data-kind={edge.kind} />
          <path d={path.head} className={styles.arrow} />
        </g>;
      })}
    </g>
    <g {...grip} data-pulling={pulling || undefined}>
      {nodes.map((node, index) => {
        const { holder } = holders.get(node.address)!;
        if (!filter.services && holder.service) return null;
        return <Wallet key={node.address} x={node.x} y={node.y} r={node.r} index={index} address={node.address} cluster={node.cluster} defs={defs}
          share={heldText(holder.balance, links, units)} name={holder.service?.name ?? names.get(node.address)}
          hue={node.cluster === null ? "none" : series.get(node.cluster) ?? "rest"} kept={node.cluster === null ? undefined : kept.get(node.cluster)}
          dim={dimmed(node.address)} selected={selected === node.address} dev={node.address === dev} service={holder.service !== null}
          large={holder.shareBps >= LARGE_BPS} joined={joined.has(node.address)} />;
      })}
    </g>
    {ties.shared.map(({ tie, node }) => <circle key={tie} cx={node.x} cy={node.y} r={node.r} className={styles.shared} onClick={() => onSelect({ kind: "medium", key: tie })}>
      <title>{"Shared wallet " + holderAddress(node.address)}</title>
    </circle>)}
  </MapStage>;
}
