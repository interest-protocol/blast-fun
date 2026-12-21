"use client";

import { useId, useState } from "react";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { SUI } from "./wallet-activity.ts";
import { PAY_COIN_ICON } from "../../coin-brand.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { holderAddress } from "./holder-address.ts";
import { share } from "./distribution-model.ts";
import { reciprocalPairs } from "./wallet-connections.ts";
import { sends, type Flow, type Layers, type Tier } from "./wallet-layers.ts";
import type { useWalletTrail } from "./use-wallet-trail.ts";
import styles from "./WalletTiers.module.css";

type View = ReturnType<typeof useWalletTrail>;
const DEPTHS = [{ value: "0", label: "Off" }, { value: "1", label: "Direct" }, { value: "2", label: "2 hops" }] as const;

export function LayerControls({ layers, change, group }: Readonly<{ group?: boolean; layers: Layers; change: (layers: Layers) => void }>) {
  return <div className={styles.controls}>
    <div><span className={styles.incoming}>Funders</span><Seg size="lg" tight aria-label="Funder layers" items={DEPTHS} value={layers.funding}
      onValueChange={funding => change({ ...layers, funding })} /></div>
    <div><span className={styles.outgoing}>{group ? "Add recipients" : "Sent to"}</span><Seg size="lg" tight aria-label="Recipient layers" items={DEPTHS} value={layers.sent}
      onValueChange={sent => change({ ...layers, sent })} /></div>
  </div>;
}

const BANDS = [-2, -1, 0, 1, 2] as const;
type Point = { x: number; y: number; r: number; address: string; tier: Tier; more: number; single: boolean };

/** A single wallet has labels on its sides. A row of siblings reserves two lines below
 * each circle. The next row always starts after a clear channel for the arrows. */
function diagram(view: View, offsets: Partial<Record<Tier, number>>, selected?: string, previous?: string) {
  const points = new Map<string, Point>();
  let top = 8;
  for (const tier of BANDS) {
    const members = view.members.filter(address => view.tiers.get(address) === tier);
    if (!members.length) continue;
    if (previous && members.includes(previous)) members.unshift(...members.splice(members.indexOf(previous), 1));
    const start = (offsets[tier] ?? 0) % members.length;
    const ordered = [...members.slice(start), ...members.slice(0, start)];
    const nodes = bandPoints(tier, ordered, top, selected);
    for (const point of nodes) points.set(point.more ? "more" + tier : point.address, point);
    top = bottom(nodes[0]!) + 56;
  }
  return { points, height: Math.max(100, top - 48) };
}

function bottom(point: Point) {
  return point.y + point.r + (point.single ? 0 : 48);
}

function bandPoints(tier: Tier, members: string[], top: number, selected?: string) {
  const visible = members.slice(0, 3);
  if (selected && members.indexOf(selected) >= 2 && members.length > 3) visible[1] = selected;
  const spread = visible.length === 2 ? 220 : 120;
  const single = visible.length === 1;
  const r = tier === 0 && single ? 43 : 36;
  return visible.map((address, slot) => ({
    x: 180 + (slot - (visible.length - 1) / 2) * spread,
    y: top + r, r, address, tier, single,
    more: slot === 2 && members.length > 3 ? members.length - 2 : 0,
  }));
}

function route(a: Point, b: Point) {
  if (a.y === b.y) {
    const sign = Math.sign(b.x - a.x);
    return "M" + (a.x + sign * (a.r + 4)) + " " + a.y + "H" + (b.x - sign * (b.r + 5));
  }
  const down = b.y > a.y;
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
    // Cross-tier shortcuts and non-adjacent siblings would run through another
    // wallet. Retain their full receipts in the transfer list.
    if (Math.abs(a.tier - b.tier) > 1 || (a.y === b.y && Math.abs(a.x - b.x) > 220)) return [];
    seen.add(key);
    const strong = both(row);
    const color = strong ? "both" : a.tier < 0 && b.tier <= 0 ? "incoming" : "outgoing";
    return [{ a, b, key, row, strong, color }];
  });
}

function tierLabel(tier: Tier, observed: boolean) {
  if (tier === 0) return "Holder";
  if (tier < 0) return observed ? "Earlier sender" : tier === -1 ? "First funder" : "Funder · 2";
  return tier === 1 ? "Recipient" : "Recipient · 2";
}

type Props = Readonly<{
  view: View; links: CoinLinks; dev: string | null; selected?: string; previous?: string;
  select: (address?: string) => void; amount: (row: Flow) => string;
}>;

/** Keep the diagram legible at phone width. The list retains every address, including the collapsed tails. */
export function WalletTiers({ view, links, dev, selected, select, amount, previous }: Props) {
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const [offsets, setOffsets] = useState<Partial<Record<Tier, number>>>({});
  const { points, height } = diagram(view, offsets, selected, previous);
  const more = (tier: Tier) => setOffsets({ ...offsets, [tier]: (offsets[tier] ?? 0) + 2 });
  const edges = connections(view, points);

  return <div className={styles.well}>
    <svg viewBox={`0 0 360 ${height}`} role="group" aria-label="Wallet connections by layer">
      <defs>
        {["incoming", "outgoing", "both"].map(color => <marker key={color} id={id + color} markerWidth="11" markerHeight="11" refX="10" refY="5.5" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
          <path d="M0 0L11 5.5L0 11Z" className={styles[color]} fill="currentColor" />
        </marker>)}
        <radialGradient id={id + "light"} cx=".3" cy=".2" r=".88">
          <stop offset="0" stopColor="var(--white)" stopOpacity=".5" /><stop offset=".54" stopColor="var(--white)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--board-shadow-45)" />
        </radialGradient>
      </defs>
      {edges.map(({ a, b, strong, key, color, row }) => <g key={key}>
        <path d={route(a, b)} className={[styles.line, styles[color]].join(" ")} data-strong={strong || undefined}
          markerStart={strong ? `url(#${id + color})` : undefined} markerEnd={`url(#${id + color})`} />
        {a.y === b.y && Math.abs(a.x - b.x) === 220 &&
          <PaymentText x={180} y={a.y - 12} native={row.coinType === SUI} label={strong ? "Both ways" : amount(row)} />}
      </g>)}
      {[...points.values()].map(point => <TierBubble key={point.more ? "more" + point.tier : point.address}
        point={point} showMore={more} view={view} links={links} dev={dev} selected={selected} select={select} light={id + "light"}
        payment={paymentLabel(view, point, amount, points)} />)}
    </svg>
    {edges.length > 0 && <div className={styles.legend}>
      {edges.some(edge => !edge.strong) && <span>One way → Weak link</span>}
      {edges.some(edge => edge.strong) && <span>Both ways ↔ Strong link</span>}
    </div>}
  </div>;
}

function paymentLabel(view: View, point: Point, amount: Props["amount"], points: Map<string, Point>) {
  const { address, tier } = point;
  if (!tier) return null;
  const rows = view.rows.filter(row => sends(row) && (tier < 0
    ? row.from === address && view.tiers.get(row.to) === tier + 1
    : row.to === address && (view.tiers.get(row.from) === tier - 1 || (tier === 2 && view.recipients.has(row.from)))));
  const first = rows[0];
  if (!first) return null;
  const parent = tier < 0 ? first.to : first.from;
  const connected = points.has(parent) && Math.abs(tier - view.tiers.get(parent)!) === 1;
  const funding = tier < 0 && first.firstFunding !== undefined ? { ...first, amount: first.firstFunding } : first;
  // Indexed totals and recent receipts can overlap. Only count distinct counterparties.
  const wallets = new Set(rows.map(row => tier < 0 ? row.to : row.from));
  const label = wallets.size > 1 ? wallets.size + " wallets" : rows.length > 1 ? "Multiple" : amount(funding);
  return { label, native: first.coinType === SUI, via: connected ? null : (tier < 0 ? "To " : "From ") + holderAddress(parent).slice(0, 6) };
}

function holderRole(address: string, view: View) {
  const within = view.rows.filter(row => sends(row) && view.tiers.get(row.from) === 0 && view.tiers.get(row.to) === 0);
  const sent = within.some(row => row.from === address);
  const received = within.some(row => row.to === address);
  if (received && !sent) return "Recipient";
  if (sent && !received) return "Sender";
  return "Holder";
}

function bubbleRole(point: Point, view: View, dev: string | null) {
  if (point.address === dev) return "DEV";
  if (point.tier === 0 && point.single) return "This wallet";
  if (point.tier === 0) return holderRole(point.address, view);
  return tierLabel(point.tier, view.rows.some(row => row.from === point.address && row.observed));
}

function hitBox(point: Point) {
  const { x, y, r, single } = point;
  return { x: single ? 4 : x - 56, y: y - r, width: single ? 352 : 112, height: bottom(point) - y + r };
}

type BubbleProps = Omit<Props, "amount"> & {
  point: Point; payment: ReturnType<typeof paymentLabel>; light: string; showMore: (tier: Tier) => void;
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
  const { x, y, r, tier, single } = point;
  const color = tier < 0 ? styles.incoming : tier > 0 ? styles.outgoing : styles.both;
  const label = holderAddress(point.address);
  if (single) return <>
    <text x={66} y={y + 5}>{payment?.via ?? role}</text>
    <text className={styles.label} x={296} y={y + (payment ? -5 : 5)}>{label}</text>
    {payment && <PaymentText x={296} y={y + 17} className={color} native={payment.native} label={payment.label} />}
  </>;
  return <>
    <text className={styles.label} x={x} y={y + r + 21}>{label}</text>
    <PaymentText x={x} y={y + r + 43} className={color} native={payment?.native} label={payment?.via ?? payment?.label ?? role} />
  </>;
}

function TierBubble({ point, view, links, dev, selected, select, light, showMore, payment }: BubbleProps) {
  const { address, x, y, r, tier, more } = point;
  const value = view.balances.get(address);
  const role = bubbleRole(point, view, dev);
  if (more) return <g><circle cx={x} cy={y} r={r} className={styles.more} /><text x={x} y={y + 5}>+{more}</text>
    <text className={styles.label} x={x} y={y + r + 18}>See more</text>
    <foreignObject {...hitBox(point)}>
      <BoardAction surface="plain" className={styles.hit} aria-label={"Show more " + tierLabel(tier, false) + " wallets"} onClick={() => showMore(tier)} />
    </foreignObject></g>;
  return <g className={styles.node} data-active={selected === address || undefined}>
    <circle cx={x} cy={y} r={r} className={styles.disc} data-core={tier === 0 || undefined} />
    <circle cx={x} cy={y} r={r} fill={`url(#${light})`} />
    <BubbleLabels point={point} payment={payment} role={role} />
    <text className={styles.percent} x={x} y={y + 5}>{value === undefined ? "—" : share(value, links.liveSupply)}</text>
    <foreignObject {...hitBox(point)}>
      <BoardAction surface="plain" className={styles.hit} aria-label={role + " " + holderAddress(address)}
        aria-pressed={selected === address} onClick={() => select(address)} />
    </foreignObject>
  </g>;
}
