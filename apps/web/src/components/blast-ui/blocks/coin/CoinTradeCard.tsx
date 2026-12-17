"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { FieldGroup } from "#web/components/blast-ui/kit/FormFields.tsx";
import { Seg, SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";

import styles from "./coin-trade-card.module.css";

export type TradeSide = "buy" | "sell";

/**
 * The one Buy/Sell card on every coin page, whatever trades the coin underneath (its bonding curve,
 * a graduated pool, a listed coin's routes). Read in order: the side, the order type, what you pay,
 * what you get, its costs, the action. Both tab rows always render, so a coin without orders still
 * puts its pay box at the same height as one with them.
 */
export function CoinTradeCard({ id, side, onSide, sideLocked = false, modes, className, children, ...data }: Readonly<{
  /** Prefix for the side tabs and their panels: `${id}-tab-buy`, `${id}-panel-buy`. */
  id: string;
  side: TradeSide;
  onSide: (side: TradeSide) => void;
  /** A trade still settling holds its side. */
  sideLocked?: boolean;
  /** Market · Limit · DCA: the order-type row under the side tabs. */
  modes: ReactNode;
  className?: string;
  children: ReactNode;
} & Record<`data-${string}`, string | boolean | undefined>>) {
  return (
    <div {...data} className={clsx(styles.card, className)} data-trade-card="">
      <SegTabs<TradeSide>
        aria-label="Trade direction"
        className={toolbar.control}
        size="lg"
        value={side}
        onValueChange={(next) => { if (!sideLocked) onSide(next); }}
        items={(["buy", "sell"] as const).map((value) => ({
          value,
          label: value === "buy" ? "Buy" : "Sell",
          id: `${id}-tab-${value}`,
          "aria-controls": `${id}-panel-${value}`,
        }))}
      />
      <div className={styles.modes}>{modes}</div>
      {children}
    </div>
  );
}

/** A side's balance beside its label: a skeleton while read, the slot kept empty when there is none. */
export function TradeBalance({ id, pending = false, figure, unit, tone, children }: Readonly<{
  id?: string;
  pending?: boolean;
  /** "2.6": the figure stays on one line. */
  figure?: ReactNode;
  /** The ticker, held to the figure by a no-break space; a long one breaks inside itself. */
  unit?: string | null;
  /** Over the balance, or a refused amount: colour only, so the line never moves. */
  tone?: "down" | null;
  /** In place of the figure: "Sign in to see your balance", a retry. */
  children?: ReactNode;
}>) {
  if (pending) return <span id={id}>Balance <SkeletonLine label="Checking balance" /></span>;
  if (children != null) return <span id={id} data-tone={tone ?? undefined} className={styles.balance}>{children}</span>;
  if (figure == null) return <span id={id} />;
  return (
    <span id={id} data-tone={tone ?? undefined} className={styles.balance}>
      Balance <span className={styles.balFigure}>{figure}</span>
      {unit ? <>{"\u00a0"}<span className="ticker">{unit}</span></> : null}
    </span>
  );
}

/**
 * One side of the trade: its label and balance on top, the amount and its coin on one row, then the
 * dollar line (kept at its height when there is no dollar value) and, on the pay side, the presets.
 * The pay side is the field; the receive side is a read-out with a quiet fill.
 */
export function TradePanel({ kind, label, labelFor, balance, amount, value, coin, usd, presets, pending = false, muted = false, className }: Readonly<{
  kind: "pay" | "receive";
  label: string;
  /** The pay side's input id: its label names it. */
  labelFor?: string;
  balance: ReactNode;
  /** The pay side's input. */
  amount?: ReactNode;
  /** The receive side's figure as text, for fitting and for the read-out. */
  value: string;
  coin: ReactNode;
  usd?: ReactNode;
  presets?: ReactNode;
  /** The receive figure is the last answer while a new amount is asked. */
  pending?: boolean;
  /** No amount yet: the figure reads as a placeholder. */
  muted?: boolean;
  className?: string;
}>) {
  const pay = kind === "pay";
  const body = <>
    <div className={styles.amtTop}>
      {pay ? <label htmlFor={labelFor}>{label}</label> : <span className={styles.lbl}>{label}</span>}
      {balance}
    </div>
    <div className={styles.amtRow}>
      <AmountFit value={value}>
        {pay ? amount : (
          <b className={clsx(styles.amtVal, "num", muted && styles.zero, pending && styles.pending)} data-out="">{value}</b>
        )}
      </AmountFit>
      {coin}
    </div>
    <div className={styles.amtFoot}>
      <span className={clsx(pending && styles.pending)}>{usd == null || usd === "" ? <span aria-hidden="true">{"\u00a0"}</span> : usd}</span>
    </div>
    {presets}
  </>;
  // The pay side is the kit's amount field (its edge and focus ring); the receive side a read-out.
  if (pay) return <FieldGroup variant="amount" className={clsx(styles.amt, toolbar.field, styles.panel, className)} data-panel="" data-trade-panel="pay">{body}</FieldGroup>;
  return <div className={clsx(styles.amt, styles.amtOut, styles.panel, className)} data-panel="" data-trade-panel="receive" aria-live="polite">{body}</div>;
}

/** The two sides, close together, as one pair. */
export function TradePair({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.swapPair}>{children}</div>;
}

/**
 * A side's coin when the trade fixes it (the coin page's own coin, a curve's payout): the picker's
 * footprint and face without its chevron, so fixed and pickable coins line up in every card.
 */
export function TradeCoin({ coin }: Readonly<{ coin: Parameters<typeof CoinMark>[0]["coin"] & Readonly<{ symbol: string }> }>) {
  return (
    <span className={clsx(styles.fixedCoin)} data-trade-coin="">
      <CoinMark coin={coin} size={28} />
      <span className={clsx(styles.tokSymbol, "ticker")}>{coin.symbol}</span>
    </span>
  );
}

/** The card's primary action; on a phone it docks to the sheet's bottom edge while the card scrolls under it. */
export function TradeDock({ docked, children }: Readonly<{ docked: boolean; children: ReactNode }>) {
  return docked ? <div className={styles.dock}>{children}</div> : children;
}

const SLIPPAGE_STEPS = [50, 100, 200] as const;

/** Max slippage under Trade details, the same three steps on every coin; a saved other value joins them. */
export function SlippageChoices({ bps, disabled = false, onChange }: Readonly<{ bps: number; disabled?: boolean; onChange: (bps: number) => void }>) {
  const items = SLIPPAGE_STEPS.map((step) => ({ value: String(step), label: bpsPercent(step) }));
  if (!items.some((item) => item.value === String(bps))) items.push({ value: String(bps), label: bpsPercent(bps) });
  return <Seg aria-label="Max slippage" className={toolbar.control} size="md" items={items} value={String(bps)}
    onValueChange={(value) => onChange(Number(value))} disabled={disabled} />;
}
