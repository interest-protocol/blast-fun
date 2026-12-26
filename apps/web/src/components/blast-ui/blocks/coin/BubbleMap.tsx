"use client";

import clsx from "clsx";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useId, type RefObject } from "react";
import type { ZoomTransform } from "d3-zoom";
import type { CoinLinks, LinkedHolder, MediumGroup } from "@blast/core/modules/launchpad-contract/links.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import type { Frame } from "./bubble-layout.ts";
import { holderAddress } from "./holder-address.ts";
import { heldText, keptShare, linkedHeadline, mediumKey, type LinkedUnits } from "./linked-holders.ts";
import { Back, Bodies, Gloss, Ring } from "./MapRing.tsx";
import { seriesTone } from "./map-series.ts";
import { BubbleLabel, MapStage } from "./MapStage.tsx";
import { flowPath, groupLabels, LARGE_BPS, segment, type Place } from "./map-drawing.ts";
import { light, type MapNode, type Placed } from "./map-placing.ts";
import { narrowed, type MapFilter, type ShownLinks } from "./map-view.ts";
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

/** Only a wallet in a group shines, and a smaller bubble has no room for it. */
const SHINES = 1.6;

type WalletProps = Readonly<{
  x: number; y: number; r: number; index: number; address: string; cluster: number | null; defs: string; share: string;
  name?: string; hue: string; kept?: number | null;
  dim: boolean; selected: boolean; dev: boolean; service: boolean; large: boolean; joined: boolean;
}>;

/** One wallet. It takes plain values, so a refresh or a pull redraws only the bubbles it changed. */
const Wallet = memo(function Wallet({ x, y, r, index, address, cluster, defs, share, name, hue, kept, dim, selected, dev, service, large, joined }: WalletProps) {
  return <g className={clsx(styles.node, seriesTone)} transform={`translate(${x} ${y})`} data-series={hue} data-id={address} data-dim={dim || undefined}>
    <g className={styles.face}>
      {cluster === null ? null : <circle r={r * 1.5} fill={`url(#${defs}-${hue}-glow)`} pointerEvents="none" />}
    <Back r={r} />
      <circle r={r} data-wallet="" data-index={index} className={styles.bubble} fill={service ? undefined : hue === "none" ? "transparent" : `url(#${defs}-${hue === "none" && large ? "large" : hue})`}
        data-selected={selected || undefined} data-dev={dev || undefined} data-service={service || undefined} data-new={joined || undefined} />
      {cluster === null ? null : <Ring x={0} y={0} r={r} kept={kept} />}
      {null}
      <BubbleLabel r={r} share={share} name={name} />
    </g>
  </g>;
});

/** The wallets of each group, and those in none: dimming all but one group sets a handful of elements, not two hundred. */
function byCluster(nodes: readonly MapNode[]) {
  const crowds = new Map<number | null, { node: MapNode; index: number }[]>();
  nodes.forEach((node, index) => {
    const crowd = crowds.get(node.cluster);
    if (crowd) crowd.push({ node, index });
    else crowds.set(node.cluster, [{ node, index }]);
  });
  return [...crowds].map(([cluster, members]) => ({ cluster, members }));
}

/** The ground a group stands on: every wallet and the way between them, in one shape. */
function Ground({ members, hue, cluster }: Readonly<{ members: readonly MapNode[]; hue: string; cluster: number }>) {
  const [hub] = members;
  if (!hub) return null;
  return <g className={clsx(styles.ground, seriesTone)} data-series={hue} data-cluster={cluster}>
    {members.slice(1).map((node) => <line key={node.address} x1={hub.x} y1={hub.y} x2={node.x} y2={node.y} />)}
    {members.map((node) => <circle key={node.address} cx={node.x} cy={node.y} r={node.r + 1.5} />)}
  </g>;
}

/** Who the pointer is on, or was: it is hidden, never emptied, because a node added to the page makes the browser
 * check the whole page's styles again and changed text does not. */
function Tip({ shown, pointed, at, links, units, name, dev, ref }: Readonly<{
  shown: boolean; pointed: Readonly<{ holder: LinkedHolder; rank: number }>; at?: Place; links: CoinLinks; units: LinkedUnits; name?: string; dev: boolean; ref: RefObject<HTMLDivElement | null>;
}>) {
  const { holder, rank } = pointed;
  const badge = dev ? "DEV" : holder.service ? SERVICE_LABELS[holder.service.kind] : null;
  return <div ref={ref} className={styles.tip} data-x={at?.x ?? 0} data-y={at?.y ?? 0} data-r={at?.r ?? 0} data-shown={(shown && at !== undefined) || undefined} aria-hidden="true">
    <span className={styles.tipRank}>{`#${rank}`}</span>
    <span className={name ? undefined : styles.mono}>{name ?? holderAddress(holder.address)}</span>
    <span className={styles.badge} data-dev={dev || undefined} data-none={badge === null || undefined}>{badge ?? "DEV"}</span>
    <b>{heldText(holder.balance, links, units)}</b>
  </div>;
}

/** Room the tip needs above a bubble, in page pixels. Without it, it goes under. */
const TIP_ROOM = 44;

/** Puts the tip beside its bubble and inside the map: under one at the top, and towards the middle from one at a side. */
function placeTip(tip: HTMLElement | null, { width, height }: Frame, at: ZoomTransform, pixels: number) {
  if (!tip) return;
  const [x, y] = at.apply([Number(tip.dataset.x), Number(tip.dataset.y)]);
  const r = Number(tip.dataset.r) * at.k;
  const below = (y - r) * pixels < TIP_ROOM;
  tip.style.translate = `${x * pixels}px ${(below ? y + r : y - r) * pixels}px`;
  tip.style.transform = `translate(${-Math.min(100, Math.max(0, 100 * x / width))}%, ${below ? ".5rem" : "calc(-100% - .5rem)"})`;
  tip.inert = x < 0 || x > width || y < 0 || y > height;
}

/** Moves the tags to their bubbles. They are HTML at their own size, whatever the zoom. */
function follow(elements: readonly HTMLElement[], { width, height }: Frame, at: ZoomTransform, pixels: number) {
  for (const element of elements) {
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
  /** Page pixels in one unit of the map, as the last draw had them. */
  const scale = useRef(0);
  const [hover, setHover] = useState<string | null>(null);
  /** The last wallet pointed at: the tip keeps its words while it is hidden. */
  const [last, setLast] = useState<string | null>(null);
  const pointed = holders.get(last ?? "") ?? holders.values().next().value;
  const spot = pointed && byAddress.get(pointed.holder.address);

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
    if (address !== null) setLast(address);
    setBusy("hover", address !== null);
    const cluster = address === null ? null : byAddress.get(address)?.cluster ?? null;
    light(svg.current, cluster === null ? null : { cluster });
  };
  const addressOf = (target: EventTarget) => target instanceof Element && target.closest("[data-wallet]")
    ? target.closest<SVGGElement>("[data-id]")?.dataset.id ?? null : null;

  useLayoutEffect(() => placeTip(tip.current, { width, height }, transform.current, scale.current), [hover, transform, width, height]);

  const crowds = useMemo(() => byCluster(nodes), [nodes]);
  const labels = useMemo(() => groupLabels(links, units, nodes, series), [links, units, nodes, series]);
  const developer = dev === null ? undefined : byAddress.get(dev);
  const lit = useMemo(() => narrowed(filter) ? new Set([...listed.clusters, ...listed.ties].flatMap(group => group.members)) : null, [filter, listed]);
  const dimmed = (address: string) => (selected !== null && address !== selected) || (lit !== null && !lit.has(address));
  // Lines that never join a group stay off a map that has groups, until asked for or a wallet they touch is pointed at.
  const allTies = filter.ties || narrowed(filter) || !links.clusters.length;
  const ties = useMemo(() => tieShapes(listed.ties, listed.legs, nodes), [listed, nodes]);
  const touched = useMemo(() => allTies || hover === null ? null
    : new Set(listed.ties.filter(({ members, via }) => members.includes(hover) || via === hover).map(mediumKey)), [allTies, hover, listed]);
  const hiddenTie = (tie: string) => (!allTies && !touched?.has(tie)) || undefined;
  const drawn = useMemo(() => ({ nodes, links, labels, names }), [nodes, links, labels, names]);
  const turn = placed.layout.turn;

  return <MapStage frame={placed.layout.frame} shape={placed.shape} label={linkedHeadline(links)} transform={transform} ref={svg} drawn={drawn} className={styles.map}
    onView={(at, pixels) => {
      scale.current = pixels;
      follow([...over.current?.children ?? []] as HTMLElement[], { width, height }, at, pixels);
      placeTip(tip.current, { width, height }, at, pixels);
    }} onGesture={on => setBusy("gesture", on)} onPointerDownCapture={onPointerDownCapture}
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
      {pointed ? <Tip ref={tip} shown={hover !== null} pointed={pointed} at={spot} links={links} units={units} dev={pointed.holder.address === dev}
        name={pointed.holder.service?.name ?? names.get(pointed.holder.address)} /> : null}
    </>}>
    <g key={turn} className={styles.links} data-pulling={pulling || undefined}>
      {links.clusters.map((cluster) => <Ground key={cluster.members[0]} cluster={cluster.id} hue={series.get(cluster.id) ?? "rest"}
        members={cluster.members.flatMap(address => byAddress.get(address) ?? []).sort((a, b) => b.r - a.r)} />)}
      {[...ties.lines].map(([key, { tie, line }]) => <g key={key} className={styles.edge} data-off={hiddenTie(tie)} onClick={() => onSelect({ kind: "medium", key: tie })}>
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
    <g {...grip} data-press="" data-pulling={pulling || undefined}>
      {crowds.map(({ cluster, members }) => <g key={cluster ?? "none"} className={styles.crowd} data-cluster={cluster ?? undefined}>{members.map(({ node, index }) => {
        const { holder } = holders.get(node.address)!;
        if (!filter.services && holder.service) return null;
        return <Wallet key={node.address} x={node.x} y={node.y} r={node.r} index={index} address={node.address} cluster={node.cluster} defs={defs}
          share={heldText(holder.balance, links, units)} name={holder.service?.name ?? names.get(node.address)}
          hue={node.cluster === null ? "none" : series.get(node.cluster) ?? "rest"} kept={node.cluster === null ? undefined : kept.get(node.cluster)}
          dim={dimmed(node.address)} selected={selected === node.address} dev={node.address === dev} service={holder.service !== null}
          large={holder.shareBps >= LARGE_BPS} joined={joined.has(node.address)} />;
      })}</g>)}
    </g>
    {ties.shared.map(({ tie, node }) => <circle key={tie} cx={node.x} cy={node.y} r={node.r} className={styles.shared} data-off={hiddenTie(tie)} onClick={() => onSelect({ kind: "medium", key: tie })}>
      <title>{"Shared wallet " + holderAddress(node.address)}</title>
    </circle>)}
  </MapStage>;
}
