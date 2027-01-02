"use client";

import type { ComponentType, ReactNode } from "react";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import { CoinAmount } from "#web/components/blast-ui/CoinAmount.tsx";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { InfoIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitPopover, KitPopoverNote, KitPopoverTrigger } from "../../kit/KitPopover.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { onlyWallet } from "./only-wallet.ts";
import { TradeSide } from "./TradeSide.tsx";
import { TraderTag } from "./wallet-concepts.tsx";
import { SIGNAL_CONCEPTS, signalDetail, type SignalName, type TradePlace } from "./wallet-tags.ts";
import styles from "./TraderSignals.module.css";

type Side = "buy" | "sell";
/** An amount of the coin a trade was paid in. */
export type QuoteSize = Readonly<{ amount: string; symbol: string; coinType?: string | null }>;
export type SignalFill = {
  side: Side; group: Exclude<SignalName, "Dev">; timestampMs: number; trader?: string | null;
  /** The fill's dollar size, its size in the quote coin and the market cap it traded at; null where unknown. */
  detail?: Readonly<{ usd: number | null; quote: QuoteSize | null; cap: string | null }>;
  /** Its size stays unsaid: the viewer hides their balances, and it is or may be theirs. */
  hidden?: boolean;
};
type SignalMark = { x: number; y: number; bucket: number; side: Side; hit?: number; dim?: boolean; fills: readonly SignalFill[] };

// Render only after hydration so the timestamp always uses the viewer’s timezone.
const tradeTime = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format;

type Wallet = (address: string) => ReactNode;
/** The badge the chart's marks wear for several trades: nothing for one. */
type Count = ComponentType<Readonly<{ trades: number; side: Side | "both"; className?: string }>>;
const copyWallet: Wallet = address => <CopyAddress inline value={address} copyLabel="Copy address" />;

/** `wallet` draws a fill's wallet; the chart passes one that also links its explorer page. `place` is where the marked trades happened. */
export function TraderSignals({ marks, Count, onInspect, wallet = copyWallet, place }: Readonly<{ marks: readonly SignalMark[]; Count: Count; onInspect?: () => void; wallet?: Wallet; place?: TradePlace }>) {
  return <div className={styles.layer}>
    {marks.map(mark => <Signal key={mark.bucket + mark.side} mark={mark} Count={Count} onInspect={onInspect} wallet={wallet} place={place} />)}
  </div>;
}

function Signal({ mark, Count, onInspect, wallet, place }: Readonly<{ mark: SignalMark; Count: Count; onInspect?: () => void; wallet: Wallet; place?: TradePlace }>) {
  const hydrated = useHydrated();
  if (!hydrated) return null;
  const { fills, x, y, hit } = mark;
  const primary = fills[0];
  const both = fills.some(fill => fill.group === primary.group && fill.side !== primary.side);
  const groups = [...new Set(fills.map(fill => fill.group))];
  const trades = [...new Set(fills.map(fill => fill.group + " · " + (fill.side === "buy" ? "Buy" : "Sell")))];
  const side = both ? "both" : primary.side;
  // A mark of two groups wears both their tags; its card counts each.
  const count = groups.length === 1 ? fills.length : 1;
  const label = [trades[0] + " · " + sizeOf(primary) + " · " + tradeTime(primary.timestampMs), ...trades.slice(1), ...(count > 1 ? [`${count} trades`] : [])].join(", ");
  return <KitPopover onOpenChange={open => { if (open) onInspect?.(); }}>
    <KitPopoverTrigger openOnHover className={styles.marker} data-chart-signal="" data-dim={mark.dim}
      aria-label={label}
      style={hydrated ? { left: x, top: y, width: hit, height: hit } : undefined}>
      <TraderTag concepts={groups.map(group => SIGNAL_CONCEPTS[group])} side={side} wallet={onlyWallet(fills)} />
      <Count trades={count} side={side} className={styles.count} />
    </KitPopoverTrigger>
    <KitPopoverNote label={trades.join(", ")}>
      <div className={styles.inspector} role="region" aria-label="Trades on this candle" tabIndex={0}>
        {groups.map(name => <Breakdown key={name} fills={fills.filter(fill => fill.group === name)} wallet={wallet} place={place} />)}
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

const sizeOf = ({ hidden, detail }: SignalFill) => hidden ? HIDDEN_AMOUNT : dollars(detail?.usd);

function Breakdown({ fills, wallet, place }: Readonly<{ fills: SignalMark["fills"]; wallet: Wallet; place?: TradePlace }>) {
  const name = fills[0].group;
  return (["buy", "sell"] as const).map(side => {
    const rows = fills.filter(fill => fill.side === side).sort((a, b) => b.timestampMs - a.timestampMs);
    if (!rows.length) return null;
    const total = rows.every(row => !row.hidden && row.detail?.usd != null) ? rows.reduce((sum, row) => sum + row.detail!.usd!, 0) : null;
    return <section key={side}>
      <header className={styles.head}>
        <TraderTag concepts={[SIGNAL_CONCEPTS[name]]} side={side} wallet={onlyWallet(rows)} />
        <strong>{name}</strong>
        <KitPopover>
          <KitPopoverTrigger render={<IconButton aria-label={`What ${name} means`} className={styles.info} size="xs"><InfoIcon /></IconButton>} />
          <KitPopoverNote>{signalDetail(name, place)}</KitPopoverNote>
        </KitPopover>
        <TradeSide side={side} />
      </header>
      {rows.length > 1 && <p className={styles.total}>{rows.length} trades{total !== null && ` · ${dollars(total)}`}</p>}
      {rows.map((row, i) => { const { timestampMs, trader, detail, hidden } = row; return <div key={timestampMs + ":" + i} className={styles.fill}>
        <dl className={styles.figures}>
          <div><dt>{side === "buy" ? "Bought" : "Sold"}</dt><dd><b data-side={hidden || detail?.usd == null ? undefined : side}>{sizeOf(row)}</b>{" "}{!hidden && detail?.quote && <CoinAmount {...detail.quote} />}</dd></div>
          <div><dt>Market cap</dt><dd>{detail?.cap ?? "Unknown"}</dd></div>
          <div><dt>Time</dt><dd><time dateTime={new Date(timestampMs).toISOString()}>{tradeTime(timestampMs)}</time></dd></div>
        </dl>
        {trader ? wallet(trader) : <span className={styles.hint}>Wallet not in the recent trade feed</span>}
      </div>; })}
    </section>;
  });
}
