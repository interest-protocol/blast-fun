"use client";

import clsx from "clsx";
import { useRef, useState, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";

import { AmountFit } from "#web/components/blast-ui/AmountFit.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { SkeletonLine } from "#web/components/blast-ui/Skeleton.tsx";
import { PencilIcon } from "#web/components/blast-ui/Icons.tsx";
import { FieldBox, FieldBoxInput } from "#web/components/blast-ui/kit/Field.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { Seg, SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { usePhoneLayout, useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { bpsPercent } from "@blast/core/lib/bps.ts";
import { HIDDEN_AMOUNT } from "@blast/core/lib/format.ts";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";

import styles from "./coin-trade-card.module.css";

export type TradeSide = "buy" | "sell";

/**
 * The one Buy/Sell card on every coin page, whatever trades the coin underneath (its bonding curve,
 * a graduated pool, a listed coin's routes). Read in order: the side, the order type, what you pay,
 * what you get, its costs, the action. The room of both tab rows is always kept, so a coin without orders still
 * puts its pay box at the same height as one with them. A phone has them side by side.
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
  const phone = usePhoneLayout();
  return (
    <div {...data} className={clsx(styles.card, className)} data-trade-card="">
      <div className={styles.tabs}>
      <SegTabs<TradeSide>
        aria-label="Trade direction"
        className={toolbar.control}
        size={phone ? "md" : "lg"}
        value={side}
        onValueChange={onSide}
        items={(["buy", "sell"] as const).map((value) => ({
          value,
          label: value === "buy" ? "Buy" : "Sell",
          id: `${id}-tab-${value}`,
          "aria-controls": `${id}-panel-${value}`,
          disabled: sideLocked && value !== side,
        }))}
      />
      <div className={styles.modes}>{modes}</div>
      </div>
      {children}
    </div>
  );
}

/** A side's balance beside its label: a skeleton while read, the slot kept empty when there is none, dots while the trader hides balances. */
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
  const { amountsHidden } = useShellPrefs();
  if (pending) return <span id={id}>Balance <SkeletonLine label="Checking balance" /></span>;
  if (children != null) return <span id={id} data-tone={tone ?? undefined} className={styles.balance}>{children}</span>;
  if (figure == null) return <span id={id} />;
  return (
    <span id={id} data-tone={tone ?? undefined} className={styles.balance}>
      Balance <span className={styles.balFigure}>{amountsHidden ? HIDDEN_AMOUNT : figure}</span>
      {unit ? <>{"\u00a0"}<span className="ticker">{unit}</span></> : null}
    </span>
  );
}

/**
 * One side of the trade, open on the card: its label and balance on top, the amount and its coin on
 * one row, then the dollar line (kept at its height when there is no dollar value) with the pay
 * side's presets at its end.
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
  /** The dollar line; null holds its place, left out there is no line. */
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
    {(usd !== undefined || presets) && <div className={styles.amtFoot}>
      <span className={clsx(pending && styles.pending)}>{usd == null || usd === "" ? <span aria-hidden="true">{"\u00a0"}</span> : usd}</span>
      {presets}
    </div>}
  </>;
  return <div aria-live={pay ? undefined : "polite"} className={clsx(styles.amt, className)} data-panel="" data-trade-panel={kind}>{body}</div>;
}

/** The two sides as one pair, parted by space. */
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

/**
 * The card's primary action, always in reach: on a phone it docks to the sheet's bottom edge while the card scrolls
 * under it, and elsewhere it sticks to the bottom of whatever scrolls. A tall step, such as a review, is not `pinned`:
 * it scrolls with the card.
 */
export function TradeDock({ docked, pinned = true, children }: Readonly<{ docked: boolean; pinned?: boolean; children: ReactNode }>) {
  // One element through every step, so what stands in it changes in place.
  const place = docked ? styles.dock : pinned ? styles.action : undefined;
  return <div className={place} data-sheet-dock={place && ""} data-trade-action={!docked && pinned ? "" : undefined}>{children}</div>;
}

const SLIPPAGE_STEPS = [50, 100, 200] as const;

/** A form that takes any slippage, not only the three steps: what is typed, and what to do with it. */
type TypedSlippage = Readonly<{ text: string; invalid: boolean; onText: (text: string) => void }>;

/**
 * Max slippage under Details, the same three steps on every form; a saved other value joins them. Where any value
 * may be set, Edit at their end turns them into a field in the same place, and reads the value once it is not a step.
 * The field stays until what is typed can be used.
 */
export function SlippageChoices({ bps, disabled = false, onChange, typed, ref }: Readonly<{ bps: number; disabled?: boolean; onChange: (bps: number) => void; typed?: TypedSlippage; ref?: Ref<HTMLInputElement> }>) {
  const [editing, setEditing] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  // First: what is typed may not be a number at all (".").
  if (typed && (editing || typed.invalid)) return <FieldBox className={styles.slippage} element="div" num surface="toolbar">
    <FieldBoxInput aria-invalid={typed.invalid} aria-label="Max slippage" autoComplete="off" autoFocus={editing} inputMode="decimal" maxLength={8} {...decimalFieldProps(typed.onText)}
      onBlur={() => setEditing(false)} onFocus={() => setEditing(true)} onKeyDown={(event) => {
        if (event.key !== "Enter" || typed.invalid) return;
        event.preventDefault();
        flushSync(() => setEditing(false));
        edit.current?.focus();
      }} readOnly={disabled} ref={ref} value={typed.text} />
    <span aria-hidden="true">%</span>
  </FieldBox>;
  const items = SLIPPAGE_STEPS.map((step) => ({ value: String(step), label: bpsPercent(step) }));
  const own = items.some((item) => item.value === String(bps)) ? null : bpsPercent(bps);
  // A press on the step that is already on is a choice too: the form's own default must not replace it later.
  const steps = <Seg plain tight={Boolean(typed)} aria-label="Max slippage" items={own && !typed ? [...items, { value: String(bps), label: own }] : items}
    value={String(bps)} onValueChange={(value) => onChange(Number(value))} onRepick={typed ? () => onChange(bps) : undefined} disabled={disabled} />;
  if (!typed) return steps;
  return <span className={styles.steps}>
    {steps}
    <KitButton aria-label={own ? `Edit max slippage, ${own}` : "Edit max slippage"} className={styles.edit} data-own={own ? "" : undefined} disabled={disabled} icon={<PencilIcon />} onClick={() => setEditing(true)} ref={edit} size="sm" variant="text">{own ?? "Edit"}</KitButton>
  </span>;
}
