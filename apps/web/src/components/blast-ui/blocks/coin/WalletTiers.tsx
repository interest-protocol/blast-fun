"use client";

import { useId, useMemo, useState } from "react";
import type { HolderCluster } from "@blast/core/modules/launchpad-contract/links.ts";
import { SUI } from "./wallet-activity.ts";
import { PAY_COIN_ICON } from "../../coin-brand.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CheckIcon, PlusIcon } from "#web/components/blast-ui/Icons.tsx";
import { holderAddress } from "./holder-address.ts";
import { keptShare } from "./linked-holders.ts";
import { Back, Bodies, Glow, Ring } from "./MapRing.tsx";
import { SERIES, seriesTone } from "./map-series.ts";
import { useBubbleDrag } from "./use-bubble-drag.ts";
import { reciprocalPairs } from "./wallet-connections.ts";
import { pairAmount, sends, type Flow, type Layers, type Tier } from "./wallet-layers.ts";
import { tierLabel, type WalletRole } from "./wallet-roles.ts";
import type { useWalletTrail } from "./use-wallet-trail.ts";
import styles from "./WalletTiers.module.css";

type View = ReturnType<typeof useWalletTrail>;
export function LayerControls({ layers, change }: Readonly<{ layers: Layers; change: (layers: Layers) => void }>) {
  return <div className={styles.controls}>
    {(["funding", "sent"] as const).map(key => {
      const active = layers[key] === "1";
      return <KitButton key={key} size="lg" variant={active ? "default" : "line"} aria-pressed={active}
        onClick={() => change({ ...layers, [key]: active ? "0" : "1" })}>
        {active ? <CheckIcon /> : <PlusIcon />}
        <span className={active ? key === "funding" ? styles.incoming : styles.outgoing : undefined}>
          {key === "funding" ? "Funders" : "More recipients"}
        </span>
      </KitButton>;
    })}
  </div>;
}

const BANDS = [-1, 0, 1] as const;
/** `row` is the largest radius beside it, so a row's labels stay level. */
type Point = { x: number; y: number; r: number; row: number; address: string; tier: Tier; more: number; single: boolean };

/** Circles by what each wallet holds, as on the main map. The smallest still fits its share and a finger. */
const LEAST = 28;
const LARGEST = 46;
function radius(view: View, address: string) {
  const held = (value: bigint | undefined) => Math.sqrt(Number(value ?? 0n));
  const largest = Math.max(...view.members.map(member => held(view.balances.get(member))));
  return largest > 0 ? Math.max(LEAST, LARGEST * held(view.balances.get(address)) / largest) : LEAST;
}

/** A single wallet has labels on its sides. A row of siblings reserves two lines below
 * each circle. The next row always starts after a clear channel for the arrows. */
function diagram(view: View, offsets: Partial<Record<Tier, number>>, selected?: string, previous?: string) {
  if (isChain(view)) {
    const points = new Map<string, Point>();
    let top = 9;
    for (const address of view.members) {
      const r = radius(view, address);
      points.set(address, { address, x: 180, y: top + r, r, row: r, tier: view.tiers.get(address)!, single: true, more: 0 });
      top += 2 * r + 48;
    }
    return { points, height: top - 39, chain: true };
  }
  const points = new Map<string, Point>();
  let top = 8;
  for (const tier of BANDS) {
    const members = view.members.filter(address => view.tiers.get(address) === tier);
    if (!members.length) continue;
    if (previous && members.includes(previous)) members.unshift(...members.splice(members.indexOf(previous), 1));
    const start = (offsets[tier] ?? 0) % members.length;
    const ordered = [...members.slice(start), ...members.slice(0, start)];
    const nodes = bandPoints(view, tier, ordered, top, selected);
    for (const point of nodes) points.set(point.more ? "more" + tier : point.address, point);
    top = bottom(nodes[0]!) + 56;
  }
  return { points, height: Math.max(100, top - 48), chain: false };
}

// Use one vertical path only if every payment can be drawn without skipping a wallet.
function isChain({ members, rows }: View) {
  if (members.length < 2 || members.length > 3) return false;
  const payments = rows.filter(sends);
  return members.slice(1).every((address, i) => payments.some(row => row.from === members[i] && row.to === address))
    && payments.every(row => Math.abs(members.indexOf(row.from) - members.indexOf(row.to)) === 1);
}

function bottom(point: Point) {
  return point.y + (point.single ? point.r : point.row + 48);
}

function bandPoints(view: View, tier: Tier, members: string[], top: number, selected?: string) {
  const visible = members.slice(0, 3);
  if (selected && members.indexOf(selected) >= 2 && members.length > 3) visible[1] = selected;
  const spread = visible.length === 2 ? 220 : 120;
  const single = visible.length === 1;
  const sizes = visible.map((address, slot) => slot === 2 && members.length > 3 ? LEAST : radius(view, address));
  const row = Math.max(...sizes);
  return visible.map((address, slot) => ({
    x: 180 + (slot - (visible.length - 1) / 2) * spread,
    y: top + row, r: sizes[slot]!, row, address, tier, single,
    more: slot === 2 && members.length > 3 ? members.length - 2 : 0,
  }));
}

function crossesMiddle(a: Point, b: Point) {
  return a.y === b.y && Math.abs(a.x - b.x) > 220;
}

/** The line keeps the shape it has at rest (`from`, `to`) while a wallet is being pulled (`a`, `b`). */
function route(from: Point, to: Point, a: Point, b: Point) {
  if (crossesMiddle(from, to)) {
    const sign = Math.sign(to.x - from.x);
    const top = Math.min(a.y, b.y) - 86;
    return "M" + (a.x + sign * a.r * .65) + " " + (a.y - a.r * .9) + "C" +
      [a.x + sign * 66, top, b.x - sign * 66, top, b.x - sign * b.r * .65, b.y - b.r * .9].join(" ");
  }
  if (from.y === to.y) {
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const [ux, uy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    return "M" + [a.x + ux * (a.r + 4), a.y + uy * (a.r + 4)].join(" ") + "L" + [b.x - ux * (b.r + 5), b.y - uy * (b.r + 5)].join(" ");
  }
  const down = to.y > from.y;
  const y1 = down ? bottom(a) + 4 : a.y - a.r - 4;
  const y2 = down ? b.y - b.r - 5 : bottom(b) + 5;
  const middle = (y1 + y2) / 2;
  return "M" + a.x + " " + y1 + "C" + [a.x, middle, b.x, middle, b.x, y2].join(" ");
}

function connections(view: View, points: Map<string, Point>) {
  const both = reciprocalPairs(view.rows);
  const seen = new Set<string>();
  return view.rows.flatMap(row => {
    const a = points.get(row.from);
    const b = points.get(row.to);
    const key = [row.from, row.to].sort().join("/");
    if (!a || !b || seen.has(key) || !sends(row)) return [];
    // Cross-tier shortcuts would run through the selected wallet.
    if (Math.abs(a.tier - b.tier) > 1) return [];
    seen.add(key);
    const strong = both(row);
    const color = strong ? "both" : a.tier < 0 && b.tier <= 0 ? "incoming" : "outgoing";
    return [{ a, b, key, row, strong, color }];
  });
}

type Props = Readonly<{
  view: View; roles: ReadonlyMap<string, WalletRole>; selected?: string; previous?: string;
  select: (address?: string) => void; amount: (row: Flow) => string;
  /** What a wallet holds, as the main map says it. */
  size: (balance: bigint) => string;
  /** The open group: its wallets keep the ring and hue they have on the main map, so an outside funder never looks like one of them. */
  group?: HolderCluster; series?: string;
}>;

/** Every colour a wallet's body can take here. */
const TONES = (["focus", "both", "developer", "holder", "incoming", "outgoing"] as const).map(tone => [tone, styles[tone]] as const);
const PLAIN = ["none", seriesTone] as const;
const GROUP_TONES = SERIES.map(name => [name, seriesTone] as const);

/** One lane of dots per direction, so a payment back runs the other way beside the first. */
const LANES = { one: [{ shift: 0, back: false }], both: [{ shift: -5, back: false }, { shift: 5, back: true }] } as const;

/** The same list for as long as every bubble has its place: a pull belongs to the list it began on, so a render alone must not end it. */
function usePlaced(points: readonly Point[]) {
  const places = JSON.stringify(points);
  return useMemo(() => JSON.parse(places) as readonly Point[], [places]);
}

/** Keep the diagram legible at phone width. The list retains every address, including the collapsed tails. */
export function WalletTiers({ view, roles, selected, select, amount, size, previous, group, series }: Props) {
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const [offsets, setOffsets] = useState<Partial<Record<Tier, number>>>({});
  const { points, height, chain } = diagram(view, offsets, selected, previous);
  const more = (tier: Tier) => setOffsets({ ...offsets, [tier]: (offsets[tier] ?? 0) + 2 });
  const edges = connections(view, points);
  const keys = [...points.keys()];
  const { bubbles, grip, onPointerDownCapture } = useBubbleDrag(usePlaced([...points.values()]), 360, height);
  const at = (point: Point) => bubbles[keys.indexOf(point.address)] ?? point;
  const headroom = edges.some(({ a, b }) => crossesMiddle(a, b) && a.y < 100) ? 64 : 0;

  return <div className={styles.well}>
    <svg viewBox={`0 ${-headroom} 360 ${height + headroom}`} role="group" aria-label="Wallet connections by layer" onPointerDownCapture={onPointerDownCapture}>
      <defs>
        {["incoming", "outgoing", "both"].map(color => <marker key={color} id={id + color} markerWidth="11" markerHeight="11" refX="10" refY="5.5" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
          <path d="M0 0L11 5.5L0 11Z" className={styles[color]} fill="currentColor" />
        </marker>)}
        <Bodies id={`${id}-body`} tones={[PLAIN, ...group ? GROUP_TONES : TONES]} />
      </defs>
      {edges.map(edge => {
        const { a, b, strong, key, color } = edge;
        const path = route(a, b, at(a), at(b));
        return <g key={key}>
          {LANES[strong ? "both" : "one"].map(({ shift, back }) => <path key={shift} d={path} transform={shift ? `translate(${a.y === b.y ? `0 ${shift}` : `${shift} 0`})` : undefined}
            className={[styles.line, styles[color]].join(" ")} data-back={back || undefined}
            markerStart={back ? `url(#${id + color})` : undefined} markerEnd={back ? undefined : `url(#${id + color})`} />)}
          {edgeLabel(edge, [at(a), at(b)], chain, view, amount, roles)}
        </g>;
      })}
      <g {...grip}>{bubbles.map((point, index) => point.more ? <MoreBubble key={"more" + point.tier} point={point} showMore={more} /> : <TierBubble key={point.address}
        point={point} index={index} view={view} size={size} roles={roles} selected={selected} select={select} group={group} series={series} bodies={`${id}-body`}
        payment={chain ? null : paymentLabel(view, point, amount, points)} />)}</g>
    </svg>
  </div>;
}

function edgeLabel(edge: ReturnType<typeof connections>[number], drawn: readonly [Point, Point], chain: boolean, view: View, amount: Props["amount"], roles: Props["roles"]) {
  const { a, b, strong, color, row } = edge;
  // The wallet already says "Both ways".
  if (strong && [a, b].some(({ address }) => roles.get(address)?.tone === "both")) return null;
  const arc = crossesMiddle(a, b);
  // Only the top row has a free area for the amount above an arc.
  if (!chain && (a.y !== b.y || (arc ? a.y >= 100 : Math.abs(a.x - b.x) !== 220))) return null;
  const x = (drawn[0].x + drawn[1].x) / 2;
  const [upper, lower] = [...drawn].sort((a, b) => a.y - b.y) as [Point, Point];
  // Halfway along the line, not between two circles of different sizes.
  const y = chain ? (upper.y + upper.r + lower.y - lower.r) / 2 : (upper.y + lower.y) / 2;
  return <PaymentText x={chain ? x + 73 : x} y={chain ? y + 5 : y - (arc ? 83 : 12)} className={styles[color]}
    native={row.coinType === SUI} label={strong ? "Both ways" : pairAmount(view.rows, row, amount)} />;
}

function paymentLabel(view: View, point: Point, amount: Props["amount"], points: Map<string, Point>) {
  const { address, tier } = point;
  if (!tier) return null;
  const rows = view.rows.filter(row => sends(row) && (tier < 0
    ? row.from === address && view.tiers.get(row.to) === tier + 1
    : row.to === address && view.tiers.get(row.from) === 0));
  const first = rows.find(row => points.has(tier < 0 ? row.to : row.from)) ?? rows[0];
  if (!first) return null;
  const parent = tier < 0 ? first.to : first.from;
  const connected = points.has(parent) && Math.abs(tier - view.tiers.get(parent)!) === 1;
  const funding = tier < 0 && first.firstFunding !== undefined ? { ...first, amount: first.firstFunding } : first;
  // Indexed totals and recent receipts can overlap. Only count distinct counterparties.
  const wallets = new Set(rows.map(row => tier < 0 ? row.to : row.from));
  const label = wallets.size > 1 ? wallets.size + " wallets" : rows.length > 1 ? "Multiple" : amount(funding);
  return { label, native: first.coinType === SUI, via: connected ? null : (tier < 0 ? "To " : "From ") + holderAddress(parent).slice(0, 6) };
}

function hitBox(point: Point) {
  const { x, y, r, single } = point;
  return { x: single ? x - 176 : x - 56, y: y - r, width: single ? 352 : 112, height: bottom(point) - y + r };
}

type BubbleProps = Omit<Props, "amount"> & {
  point: Point; payment: ReturnType<typeof paymentLabel>; showMore: (tier: Tier) => void;
  index: number; bodies: string;
};

function PaymentText({ label, native, x, y, className }: Readonly<{ label: string; native?: boolean; x: number; y: number; className?: string }>) {
  if (!native || !label.endsWith(" SUI")) return <text x={x} y={y} className={className}>{label}</text>;
  const number = label.slice(0, -4);
  return <g aria-label={label}>
    <text x={x - 10} y={y} className={className}>{number}</text>
    <image href={PAY_COIN_ICON.SUI} x={x - 6 + number.length * 5} y={y - 14} width={16} height={18} />
  </g>;
}

function BubbleLabels({ point, payment, role }: Pick<BubbleProps, "point" | "payment"> & { role: string }) {
  const { x, y, row, tier, single } = point;
  const color = tier < 0 ? styles.incoming : tier > 0 ? styles.outgoing : styles.both;
  const label = holderAddress(point.address);
  if (single) return <>
    <text className={styles.role} x={x - 114} y={y + 5}>{payment?.via ?? role}</text>
    <text className={styles.label} x={x + 116} y={y + (payment ? -5 : 5)}>{label}</text>
    {payment && <PaymentText x={x + 116} y={y + 17} className={color} native={payment.native} label={payment.label} />}
  </>;
  return <>
    <text className={styles.label} x={x} y={y + row + 21}>{label}</text>
    <PaymentText x={x} y={y + row + 43} className={payment ? color : styles.role} native={payment?.native} label={payment?.via ?? payment?.label ?? role} />
  </>;
}

function MoreBubble({ point, showMore }: Pick<BubbleProps, "point" | "showMore">) {
  const { x, y, r, tier, more } = point;
  return <g><circle cx={x} cy={y} r={r} className={styles.more} /><text x={x} y={y + 5}>+{more}</text>
    <text className={styles.label} x={x} y={y + point.row + 21}>See more</text>
    <foreignObject {...hitBox(point)}>
      <BoardAction surface="plain" className={styles.hit} aria-label={"Show more " + tierLabel(tier) + " wallets"} onClick={() => showMore(tier)} />
    </foreignObject></g>;
}

/** Colour marks what is open: the group's own wallets, or the wallet or tie. Whoever paid them or got paid has a plain body. */
function bodyOf({ group, series, point }: Pick<BubbleProps, "group" | "series" | "point">, tone: string) {
  if (!group) return point.tier === 0 ? tone : "none";
  return group.members.includes(point.address) && series && series !== "rest" ? series : "none";
}

function TierBubble({ point, index, bodies, group, series, view, size, roles, selected, select, payment }: Omit<BubbleProps, "showMore">) {
  const { address, x, y, r } = point;
  const value = view.balances.get(address);
  const role = roles.get(address)!;
  const showDev = role.tone === "developer" && payment && (!point.single || payment.via);
  const member = group?.members.includes(address) ?? false;
  const body = bodyOf({ group, series, point }, role.tone);
  return <g className={[styles.node, styles[role.tone]].join(" ")} data-active={selected === address || undefined}>
    {body === "none" ? null : <Glow x={x} y={y} r={r} fill={`${bodies}-${body}`} />}
    <Back cx={x} cy={y} r={r} />
    <circle cx={x} cy={y} r={r} className={styles.disc} fill={`url(#${bodies}-${body})`} />
    <g className={member ? seriesTone : undefined} data-series={series}>
      <Ring x={x} y={y} r={r} kept={member ? keptShare(group!.soldBps) : null} />
    </g>
    {showDev && <text className={styles.role} x={x} y={y - 5}>DEV</text>}
    <BubbleLabels point={point} payment={payment} role={role.label} />
    <text className={styles.percent} data-small={r < 36 || undefined} x={x} y={y + (showDev ? 15 : 5)}>{value === undefined ? "—" : size(value)}</text>
    <foreignObject {...hitBox(point)}>
      <BoardAction surface="plain" className={styles.hit} aria-label={role.label + " " + holderAddress(address)}
        aria-pressed={selected === address} onClick={() => select(address)} />
    </foreignObject>
    {/* The button above stays the keyboard and screen-reader path; this disc is what a pointer grabs. */}
    <circle data-wallet="" data-index={index} cx={x} cy={y} r={r} className={styles.grip} onClick={() => select(address)} />
  </g>;
}
