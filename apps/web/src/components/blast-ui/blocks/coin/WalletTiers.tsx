"use client";

import { useId, useState } from "react";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { SUI } from "./wallet-activity.ts";
import { PAY_COIN_ICON } from "../../coin-brand.ts";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CheckIcon, PlusIcon } from "#web/components/blast-ui/Icons.tsx";
import { holderAddress } from "./holder-address.ts";
import { share } from "./distribution-model.ts";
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
type Point = { x: number; y: number; r: number; address: string; tier: Tier; more: number; single: boolean };

/** A single wallet has labels on its sides. A row of siblings reserves two lines below
 * each circle. The next row always starts after a clear channel for the arrows. */
function diagram(view: View, offsets: Partial<Record<Tier, number>>, selected?: string, previous?: string) {
  if (isChain(view)) {
    const points = new Map<string, Point>();
    for (const [i, address] of view.members.entries()) {
      points.set(address, { address, x: 180, y: 48 + 123 * i, r: 39, tier: view.tiers.get(address)!, single: true, more: 0 });
    }
    return { points, height: 96 + 123 * (points.size - 1), chain: true };
  }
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

function crossesMiddle(a: Point, b: Point) {
  return a.y === b.y && Math.abs(a.x - b.x) > 220;
}

function route(a: Point, b: Point) {
  if (crossesMiddle(a, b)) {
    const sign = Math.sign(b.x - a.x);
    const top = a.y - 86;
    return "M" + (a.x + sign * 24) + " " + (a.y - 33) + "C" +
      [a.x + sign * 66, top, b.x - sign * 66, top, b.x - sign * 24, b.y - 33].join(" ");
  }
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
    // Cross-tier shortcuts would run through the selected wallet.
    if (Math.abs(a.tier - b.tier) > 1) return [];
    seen.add(key);
    const strong = both(row);
    const color = strong ? "both" : a.tier < 0 && b.tier <= 0 ? "incoming" : "outgoing";
    return [{ a, b, key, row, strong, color }];
  });
}

type Props = Readonly<{
  view: View; links: CoinLinks; roles: ReadonlyMap<string, WalletRole>; selected?: string; previous?: string;
  select: (address?: string) => void; amount: (row: Flow) => string;
}>;

/** Keep the diagram legible at phone width. The list retains every address, including the collapsed tails. */
export function WalletTiers({ view, links, roles, selected, select, amount, previous }: Props) {
  const id = useId().replace(/[^a-z0-9]/gi, "");
  const [offsets, setOffsets] = useState<Partial<Record<Tier, number>>>({});
  const { points, height, chain } = diagram(view, offsets, selected, previous);
  const more = (tier: Tier) => setOffsets({ ...offsets, [tier]: (offsets[tier] ?? 0) + 2 });
  const edges = connections(view, points);
  const headroom = edges.some(({ a, b }) => crossesMiddle(a, b) && a.y < 100) ? 64 : 0;

  return <div className={styles.well}>
    <svg viewBox={`0 ${-headroom} 360 ${height + headroom}`} role="group" aria-label="Wallet connections by layer">
      <defs>
        {["incoming", "outgoing", "both"].map(color => <marker key={color} id={id + color} markerWidth="11" markerHeight="11" refX="10" refY="5.5" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
          <path d="M0 0L11 5.5L0 11Z" className={styles[color]} fill="currentColor" />
        </marker>)}
      </defs>
      {edges.map(edge => {
        const { a, b, strong, key, color } = edge;
        return <g key={key}>
          <path d={route(a, b)} className={[styles.line, styles[color]].join(" ")} data-strong={strong || undefined}
            markerStart={strong ? `url(#${id + color})` : undefined} markerEnd={`url(#${id + color})`} />
          {edgeLabel(edge, chain, view, amount, roles)}
        </g>;
      })}
      {[...points.values()].map(point => <TierBubble key={point.more ? "more" + point.tier : point.address}
        point={point} showMore={more} view={view} links={links} roles={roles} selected={selected} select={select}
        payment={chain ? null : paymentLabel(view, point, amount, points)} />)}
    </svg>
  </div>;
}

function edgeLabel(edge: ReturnType<typeof connections>[number], chain: boolean, view: View, amount: Props["amount"], roles: Props["roles"]) {
  const { a, b, strong, color, row } = edge;
  if (strong && roles.get(a.address)?.tone === "both" && roles.get(b.address)?.tone === "both") return null;
  const arc = crossesMiddle(a, b);
  // Only the top row has a free area for the amount above an arc.
  if (!chain && (a.y !== b.y || (arc ? a.y >= 100 : Math.abs(a.x - b.x) !== 220))) return null;
  const y = chain ? (a.y + b.y) / 2 + 5 : a.y - (arc ? 83 : 12);
  return <PaymentText x={chain ? 253 : 180} y={y} className={styles[color]}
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
  return { x: single ? 4 : x - 56, y: y - r, width: single ? 352 : 112, height: bottom(point) - y + r };
}

type BubbleProps = Omit<Props, "amount"> & {
  point: Point; payment: ReturnType<typeof paymentLabel>; showMore: (tier: Tier) => void;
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
    <text className={styles.role} x={66} y={y + 5}>{payment?.via ?? role}</text>
    <text className={styles.label} x={296} y={y + (payment ? -5 : 5)}>{label}</text>
    {payment && <PaymentText x={296} y={y + 17} className={color} native={payment.native} label={payment.label} />}
  </>;
  return <>
    <text className={styles.label} x={x} y={y + r + 21}>{label}</text>
    <PaymentText x={x} y={y + r + 43} className={payment ? color : styles.role} native={payment?.native} label={payment?.via ?? payment?.label ?? role} />
  </>;
}

function TierBubble({ point, view, links, roles, selected, select, showMore, payment }: BubbleProps) {
  const { address, x, y, r, tier, more } = point;
  const value = view.balances.get(address);
  const role = roles.get(address)!;
  if (more) return <g><circle cx={x} cy={y} r={r} className={styles.more} /><text x={x} y={y + 5}>+{more}</text>
    <text className={styles.label} x={x} y={y + r + 18}>See more</text>
    <foreignObject {...hitBox(point)}>
      <BoardAction surface="plain" className={styles.hit} aria-label={"Show more " + tierLabel(tier) + " wallets"} onClick={() => showMore(tier)} />
    </foreignObject></g>;
  const showDev = role.tone === "developer" && payment && (!point.single || payment.via);
  return <g className={[styles.node, styles[role.tone]].join(" ")} data-active={selected === address || undefined}
    data-focus={role.tone === "focus" || undefined}>
    <circle cx={x} cy={y} r={r} className={styles.disc} />
    {showDev && <text className={styles.role} x={x} y={y - 5}>DEV</text>}
    <BubbleLabels point={point} payment={payment} role={role.label} />
    <text className={styles.percent} x={x} y={y + (showDev ? 15 : 5)}>{value === undefined ? "—" : share(value, links.liveSupply)}</text>
    <foreignObject {...hitBox(point)}>
      <BoardAction surface="plain" className={styles.hit} aria-label={role.label + " " + holderAddress(address)}
        aria-pressed={selected === address} onClick={() => select(address)} />
    </foreignObject>
  </g>;
}
