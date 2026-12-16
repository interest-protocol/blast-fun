"use client";

import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { SignalGlyph, type SignalName } from "./SignalGlyph.tsx";
import styles from "./TraderSignals.module.css";

export type SignalFill = { group: Exclude<SignalName, "Developer">; timestampMs: number; trader?: string | null };
type SignalMark = { x: number; y: number; bucket: number; side: "buy" | "sell"; dim?: boolean; fills: readonly SignalFill[] };

// Render only after hydration so the timestamp always uses the viewer’s timezone.
const tradeTime = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format;

export function TraderSignals({ marks }: Readonly<{ marks: readonly SignalMark[] }>) {
  return <div className={styles.layer}>
    {marks.map(mark => <Signal key={mark.bucket + mark.side} mark={mark} />)}
  </div>;
}

function Signal({ mark }: Readonly<{ mark: SignalMark }>) {
  const hydrated = useHydrated();
  if (!hydrated) return null;
  const { side, fills, x, y } = mark;
  const direction = side === "buy" ? "Buy" : "Sell";
  const groups = [...new Set(fills.map(fill => fill.group))];
  return <KitPopover>
    <KitPopoverTrigger openOnHover className={styles.marker} data-dim={mark.dim}
      aria-label={groups.join(", ") + " · " + direction + " · " + tradeTime(fills[0].timestampMs)}
      style={hydrated ? { left: x, top: y } : undefined}>
      <SignalGlyph name={groups[0]} side={side} />
      {fills.length > 1 && <span aria-hidden="true">+</span>}
    </KitPopoverTrigger>
    <KitPopoverNote label={groups.join(", ") + " · " + direction}>
      <div className={styles.inspector}>
        {groups.map(name => <section key={name}>
          <strong><SignalGlyph name={name} side={side} />{name} · {direction}</strong>
          {fills.filter(fill => fill.group === name).sort((a, b) => b.timestampMs - a.timestampMs).map(({ timestampMs, trader }, i) =>
            <div key={timestampMs + ":" + i}>
              <time dateTime={new Date(timestampMs).toISOString()}>{tradeTime(timestampMs)}</time>
              {trader && <CopyAddress inline value={trader} copyLabel="Copy address" />}
            </div>)}
        </section>)}
      </div>
    </KitPopoverNote>
  </KitPopover>;
}
