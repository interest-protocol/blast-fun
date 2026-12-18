"use client";

import type { ReactNode } from "react";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { SignalGlyph, type SignalName } from "./wallet-concepts.tsx";
import { smartMoneyRule } from "./smart-money-rule.ts";
import type { SmartMoneyRule } from "@blast/core/modules/social/contracts/smart-money.ts";
import styles from "./TraderSignals.module.css";

type Side = "buy" | "sell";
export type SignalFill = {
  side: Side; group: Exclude<SignalName, "Dev">; timestampMs: number; trader?: string | null;
  /** The fill's dollar size, its size in the quote coin and the market cap it traded at; null where unknown. */
  detail?: Readonly<{ usd: number | null; quote: string | null; cap: string | null }>;
};
type SignalMark = { x: number; y: number; bucket: number; side: Side; hit?: number; dim?: boolean; fills: readonly SignalFill[] };

// Render only after hydration so the timestamp always uses the viewer’s timezone.
const tradeTime = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format;

type Wallet = (address: string) => ReactNode;
const copyWallet: Wallet = address => <CopyAddress inline value={address} copyLabel="Copy address" />;

/**
 * `wallet` draws a fill's wallet; the chart passes one that also links its explorer page.
 * `smartRule` is the rule the trader read tagged Smart Money by; absent is the original net-profit rule.
 */
export function TraderSignals({ marks, onInspect, wallet = copyWallet, smartRule }: Readonly<{ marks: readonly SignalMark[]; onInspect?: () => void; wallet?: Wallet; smartRule?: SmartMoneyRule }>) {
  return <div className={styles.layer}>
    {marks.map(mark => <Signal key={mark.bucket + mark.side} mark={mark} onInspect={onInspect} wallet={wallet} smartRule={smartRule} />)}
  </div>;
}

function Signal({ mark, onInspect, wallet, smartRule }: Readonly<{ mark: SignalMark; onInspect?: () => void; wallet: Wallet; smartRule?: SmartMoneyRule }>) {
  const hydrated = useHydrated();
  if (!hydrated) return null;
  const { fills, x, y, hit } = mark;
  const primary = fills[0];
  const both = fills.some(fill => fill.group === primary.group && fill.side !== primary.side);
  const groups = [...new Set(fills.map(fill => fill.group))];
  const trades = [...new Set(fills.map(fill => fill.group + " · " + (fill.side === "buy" ? "Buy" : "Sell")))];
  const label = [trades[0] + " · " + dollars(primary.detail?.usd) + " · " + tradeTime(primary.timestampMs), ...trades.slice(1)].join(", ");
  return <KitPopover onOpenChange={open => { if (open) onInspect?.(); }}>
    <KitPopoverTrigger openOnHover className={styles.marker} data-dim={mark.dim}
      aria-label={label}
      style={hydrated ? { left: x, top: y, width: hit, height: hit } : undefined}>
      <SignalGlyph name={primary.group} others={groups.slice(1)} side={both ? "both" : primary.side} />
      {groups.length === 1 && fills.length > 1 && <span aria-hidden="true">+</span>}
    </KitPopoverTrigger>
    <KitPopoverNote label={trades.join(", ")}>
      <div className={styles.inspector} role="region" aria-label="Trades on this candle" tabIndex={0}>
        {groups.map(name => <Breakdown key={name} fills={fills.filter(fill => fill.group === name)} wallet={wallet} smartRule={smartRule} />)}
      </div>
    </KitPopoverNote>
  </KitPopover>;
}

const usdText = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
/** A fill's dollars as the card prints them; under a cent reads as such, never $0. */
function dollars(value: number | null | undefined) {
  if (value == null) return "USD size unknown";
  return value > 0 && value < .01 ? "<$0.01" : usdText.format(value);
}

/** What each group means, in a line, where the marker is read. Smart Money's comes from the read. */
const GROUP_HINTS: Readonly<Record<Exclude<SignalFill["group"], "Smart Money">, string>> = {
  "Top Traders": "Top 10% by profit on this coin",
  "Large trades": "Top 10% by size of the latest 100 swaps",
};

function groupHint(name: SignalFill["group"], smartRule?: SmartMoneyRule) {
  return name === "Smart Money" ? smartMoneyRule(smartRule).short : GROUP_HINTS[name];
}

function Breakdown({ fills, wallet, smartRule }: Readonly<{ fills: SignalMark["fills"]; wallet: Wallet; smartRule?: SmartMoneyRule }>) {
  const name = fills[0].group;
  return (["buy", "sell"] as const).map(side => {
    const rows = fills.filter(fill => fill.side === side).sort((a, b) => b.timestampMs - a.timestampMs);
    if (!rows.length) return null;
    const total = rows.every(row => row.detail?.usd != null) ? rows.reduce((sum, row) => sum + row.detail!.usd!, 0) : null;
    return <section key={side}>
      <strong><SignalGlyph name={name} side={side} />{name} · {side === "buy" ? "Buy ▲" : "Sell ▼"}{rows.length > 1 && <span className={styles.total}> · {rows.length} trades{total !== null && ` · ${dollars(total)}`}</span>}</strong>
      <span className={styles.hint}>{groupHint(name, smartRule)}</span>
      {rows.map(({ timestampMs, trader, detail }, i) => <div key={timestampMs + ":" + i} className={styles.fill}>
        <time dateTime={new Date(timestampMs).toISOString()}>{tradeTime(timestampMs)}</time>
        <dl className={styles.figures}>
          <div><dt>Size</dt><dd>{dollars(detail?.usd)}{detail?.quote && <span> · {detail.quote}</span>}</dd></div>
          <div><dt>Market cap</dt><dd>{detail?.cap ?? "Unknown"}</dd></div>
        </dl>
        {trader ? wallet(trader) : <span className={styles.hint}>Wallet not in the recent trade feed</span>}
      </div>)}
    </section>;
  });
}
