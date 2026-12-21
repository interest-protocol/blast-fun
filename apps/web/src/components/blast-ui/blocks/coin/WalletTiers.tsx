"use client";

import { useId } from "react";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { holderAddress } from "./holder-address.ts";
import { share } from "./distribution-model.ts";
import { reciprocalPairs } from "./wallet-connections.ts";
import { sends, type Flow, type Layers, type Tier } from "./wallet-layers.ts";
import type { useWalletTrail } from "./use-wallet-trail.ts";
import styles from "./WalletTiers.module.css";

type View = ReturnType<typeof useWalletTrail>;
const DEPTHS = [{ value: "0", label: "Off" }, { value: "1", label: "1" }, { value: "2", label: "2" }] as const;

export function LayerControls({ layers, change }: Readonly<{ layers: Layers; change: (layers: Layers) => void }>) {
  return <div className={styles.controls}>
    <div>Funders<Seg size="md" aria-label="Funder layers" items={DEPTHS} value={layers.funding}
      onValueChange={funding => change({ ...layers, funding })} /></div>
    <div>Sent to<Seg size="md" aria-label="Recipient layers" items={DEPTHS} value={layers.sent}
      onValueChange={sent => change({ ...layers, sent })} /></div>
  </div>;
}

const BANDS = [-2, -1, 0, 1, 2] as const;
const ROW = 140;
type Point = { x: number; y: number; r: number; address: string; tier: Tier; more: number };

function diagram(view: View, selected?: string) {
  const bands = BANDS.map(tier => ({ tier, members: view.members.filter(address => view.tiers.get(address) === tier) }))
    .filter(band => band.members.length);
  const points = new Map<string, Point>();
  for (const [index, { tier, members }] of bands.entries()) {
    for (const point of bandPoints(tier, members, index, selected)) {
      points.set(point.more ? "more" + tier : point.address, point);
    }
  }
  return { points, height: bands.length * ROW };
}

function bandPoints(tier: Tier, members: string[], index: number, selected?: string) {
  const visible = members.slice(0, 3);
  if (selected && members.indexOf(selected) >= 2 && members.length > 3) visible[1] = selected;
  const spread = visible.length === 2 ? 214 : 114;
  return visible.map((address, slot) => ({
    x: 180 + (slot - (visible.length - 1) / 2) * spread,
    y: index * ROW + 66, r: tier === 0 ? 34 : 27, address, tier,
    more: slot === 2 && members.length > 3 ? members.length - 2 : 0,
  }));
}

function arrow(a: Point, b: Point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  const ux = dx / length;
  const uy = dy / length;
  return { x1: a.x + ux * (a.r + 4), y1: a.y + uy * (a.r + 4), x2: b.x - ux * (b.r + 4), y2: b.y - uy * (b.r + 4) };
}

function connections(view: View, points: Map<string, Point>) {
  const both = reciprocalPairs(view.rows);
  const seen = new Set<string>();
  return view.rows.flatMap(row => {
    const a = points.get(row.from);
    const b = points.get(row.to);
    const key = [row.from, row.to].sort().join("/");
    if (!a || !b || seen.has(key) || !sends(row)) return [];
    seen.add(key);
    return [{ a, b, key, row, strong: both(row) }];
  });
}

function tierLabel(tier: Tier, observed: boolean) {
  if (tier === 0) return "Group";
  if (tier < 0) return observed ? "Earlier sender" : tier === -1 ? "First funder" : "Funder · 2";
  return tier === 1 ? "Recipient" : "Recipient · 2";
}

type Props = Readonly<{
  view: View; links: CoinLinks; dev: string | null; selected?: string;
  select: (address?: string) => void; amount: (row: Flow) => string;
}>;

/** Keep the diagram legible at phone width. The list retains every address, including the collapsed tails. */
export function WalletTiers({ view, links, dev, selected, select, amount }: Props) {
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const { points, height } = diagram(view, selected);
  const edges = connections(view, points);

  return <div className={styles.well}>
    <svg viewBox={`0 0 360 ${height}`} role="group" aria-label="Wallet connections by layer">
      <defs>
        <marker id={id} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
          <path d="M0 0L7 3.5L0 7Z" className={styles.arrow} />
        </marker>
        <radialGradient id={id + "light"} cx=".3" cy=".2" r=".88">
          <stop offset="0" stopColor="var(--white)" stopOpacity=".5" /><stop offset=".54" stopColor="var(--white)" stopOpacity="0" />
          <stop offset="1" stopColor="var(--board-shadow-45)" />
        </radialGradient>
      </defs>
      {edges.map(({ a, b, strong, key }) => <line key={key} {...arrow(a, b)} className={styles.line} data-strong={strong || undefined}
        markerStart={strong ? `url(#${id})` : undefined} markerEnd={`url(#${id})`} />)}
      {edges.map(({ a, b, row, strong, key }) => {
        const y = (a.y + b.y) / 2;
        if (Math.abs(a.y - b.y) > ROW || (a.y === b.y && Math.abs(a.x - b.x) !== 214)) return null;
        if (edges.filter(edge => edge.a.y + edge.b.y === y * 2).length > 1) return null;
        return <text key={key} className={styles.amount} x={180} y={a.y === b.y ? y - 10 : y + 9}>{strong ? "Both ways" : amount(row)}</text>;
      })}
      {[...points.values()].map(point => <TierBubble key={point.more ? "more" + point.tier : point.address}
        point={point} view={view} links={links} dev={dev} selected={selected} select={select} light={id + "light"} />)}
    </svg>
    <div className={styles.legend}><span>⇢ One way · Weak</span><span>↔ Both ways · Strong</span></div>
  </div>;
}

function TierBubble({ point, view, links, dev, selected, select, light }: Omit<Props, "amount"> & { point: Point; light: string }) {
  const { address, x, y, r, tier, more } = point;
  const value = view.balances.get(address);
  const label = holderAddress(address);
  const role = address === dev ? "DEV" : tierLabel(tier, view.rows.some(row => row.from === address && row.observed));
  const activate = () => select(selected === address ? undefined : address);
  if (more) return <g><circle cx={x} cy={y} r={r} className={styles.more} /><text x={x} y={y + 5}>+{more}</text></g>;
  return <g className={styles.node} data-active={selected === address || undefined}>
    <circle cx={x} cy={y} r={r} className={styles.disc} data-core={tier === 0 || undefined} />
    <circle cx={x} cy={y} r={r} fill={`url(#${light})`} />
    <text className={styles.label} x={x} y={y - r - 10}>{role}</text>
    <text className={styles.percent} x={x} y={y + 5}>{value === undefined ? "—" : share(value, links.liveSupply)}</text>
    <text className={styles.label} x={x} y={y + r + 18}>{label}</text>
    <foreignObject x={x - 54} y={y - 56} width={108} height={112}>
      <BoardAction surface="plain" className={styles.hit} aria-label={role + " " + label}
        aria-pressed={selected === address} onClick={activate} />
    </foreignObject>
  </g>;
}
