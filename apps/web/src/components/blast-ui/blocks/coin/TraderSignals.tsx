"use client";

import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { SignalGlyph, type SignalName } from "./SignalGlyph.tsx";
import styles from "./TraderSignals.module.css";

type Side = "buy" | "sell";
export type SignalFill = { side: Side; group: Exclude<SignalName, "Developer">; timestampMs: number; trader?: string | null };
type SignalMark = { x: number; y: number; bucket: number; side: Side; hit?: number; dim?: boolean; fills: readonly SignalFill[] };

// Render only after hydration so the timestamp always uses the viewer’s timezone.
const tradeTime = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format;

export function TraderSignals({ marks, onInspect }: Readonly<{ marks: readonly SignalMark[]; onInspect?: () => void }>) {
  return <div className={styles.layer}>
    {marks.map(mark => <Signal key={mark.bucket + mark.side} mark={mark} onInspect={onInspect} />)}
  </div>;
}

function Signal({ mark, onInspect }: Readonly<{ mark: SignalMark; onInspect?: () => void }>) {
  const hydrated = useHydrated();
  if (!hydrated) return null;
  const { fills, x, y, hit } = mark;
  const primary = fills[0];
  const both = fills.some(fill => fill.group === primary.group && fill.side !== primary.side);
  const groups = [...new Set(fills.map(fill => fill.group))];
  const trades = [...new Set(fills.map(fill => fill.group + " · " + (fill.side === "buy" ? "Buy" : "Sell")))];
  const label = [trades[0] + " · " + tradeTime(primary.timestampMs), ...trades.slice(1)].join(", ");
  return <KitPopover onOpenChange={open => { if (open) onInspect?.(); }}>
    <KitPopoverTrigger openOnHover className={styles.marker} data-dim={mark.dim}
      aria-label={label}
      style={hydrated ? { left: x, top: y, width: hit, height: hit } : undefined}>
      <SignalGlyph name={primary.group} others={groups.slice(1)} side={both ? "both" : primary.side} />
      {groups.length === 1 && fills.length > 1 && <span aria-hidden="true">+</span>}
    </KitPopoverTrigger>
    <KitPopoverNote label={trades.join(", ")}>
      <div className={styles.inspector} role="region" aria-label="Trades on this candle" tabIndex={0}>
        {groups.map(name => <Breakdown key={name} fills={fills.filter(fill => fill.group === name)} />)}
      </div>
    </KitPopoverNote>
  </KitPopover>;
}

function Breakdown({ fills }: Readonly<{ fills: SignalMark["fills"] }>) {
  const name = fills[0].group;
  return (["buy", "sell"] as const).map(side => {
    const rows = fills.filter(fill => fill.side === side).sort((a, b) => b.timestampMs - a.timestampMs);
    if (!rows.length) return null;
    return <section key={side}>
      <strong><SignalGlyph name={name} side={side} />{name} · {side === "buy" ? "Buy" : "Sell"}</strong>
      {rows.map(({ timestampMs, trader }, i) => <div key={timestampMs + ":" + i}>
        <time dateTime={new Date(timestampMs).toISOString()}>{tradeTime(timestampMs)}</time>
        {trader && <CopyAddress inline value={trader} copyLabel="Copy address" />}
      </div>)}
    </section>;
  });
}
