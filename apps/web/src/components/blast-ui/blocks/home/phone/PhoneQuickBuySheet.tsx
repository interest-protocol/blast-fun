"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import clsx from "clsx";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import { useId } from "react";

import { FieldInput, Presets } from "../../../kit/Field.tsx";
import { AlertCircleIcon, BoltIcon, CheckIcon, WalletIcon } from "../../../Icons.tsx";
import { KitSheet, KitSheetClose, KitSheetHeader, KitSheetPopup } from "../../../kit/KitSheet.tsx";
import { PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { useBackToProfileMenu } from "../../../shell-actions.tsx";
import styles from "./PhoneQuickBuySheet.module.css";
import { presetSaid, type QuickPreset } from "../quick-preset.ts";

/** What the sheet says under the presets: a hint while the field is empty, red while the wallet holds less. */
export type QuickBuyNote = Readonly<{ text: string; low: boolean }>;

export type PhoneQuickBuySheetProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  coin: PayCoin;
  onCoin: (coin: PayCoin) => void;
  /** Each pay coin's balance as shown ("1,234.50"); null until the wallet read lands. */
  balances: Readonly<Record<PayCoin, string | null>>;
  /** The field as typed. */
  amount: string;
  onAmount: (typed: string) => void;
  /** One-tap shares of the balance (25, 50, 75%, Max), each with the amount it fills in; null until the balance is read. */
  presets: readonly QuickPreset[];
  /** The trader hides amounts: presets are named by their share alone. */
  amountsHidden?: boolean;
  /** The field's amount is more than the wallet holds. */
  low: boolean;
  note: QuickBuyNote | null;
  /** What each buy costs in dollars ("$36.20", null without a price) and how many the wallet covers; null hides the receipt. */
  receipt: Readonly<{ each: string | null; left: string }> | null;
  /** The phone's Profile menu opened it, so the arrow leads there again. The board opens it from its own Buy. */
  fromMenu?: boolean;
}>;

const COINS: readonly PayCoin[] = ["SUI", "USDC"];

function CoinMark({ coin, size }: Readonly<{ coin: PayCoin; size: 14 | 18 | 20 }>) {
  // eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it
  return <img alt="" className={styles.mark} height={size} src={PAY_COIN_ICON[coin]} width={size} />;
}

/**
 * The phone's Quick buy sheet (the profile menu's "Quick buy"): Pay with, the amount every ⚡ spends
 * with its presets, what one buy costs and how many the wallet covers, and Done. It only sets the
 * amount; a buy stays one tap. Every change applies as it is made.
 */
export function PhoneQuickBuySheet({ open, onOpenChange, coin, onCoin, balances, amount, onAmount, presets, amountsHidden = false, low, note, receipt, fromMenu = true }: PhoneQuickBuySheetProps) {
  const payLabel = useId();
  const field = useId();
  const noteId = useId();
  const balance = balances[coin];
  const back = useBackToProfileMenu(() => onOpenChange(false));
  return (
    <KitSheet onOpenChange={onOpenChange} open={open}>
      <KitSheetPopup initialFocus={() => document.querySelector<HTMLElement>(`[aria-labelledby="${CSS.escape(payLabel)}"] [aria-checked="true"]`)}>
        <KitSheetHeader icon={<BoltIcon size={20} />} onBack={fromMenu ? back : undefined} title="Quick Buy Settings" />
        <div className={styles.body}>
          <div className="flt-g">
            <span className={clsx("k-flabel", styles.label)} id={payLabel}>Pay with</span>
            <Seg
              aria-labelledby={payLabel}
              className={styles.pay}
              items={COINS.map((each) => ({
                value: each,
                "aria-label": balances[each] === null ? `Pay with ${each}` : `Pay with ${each}, balance ${balances[each]}`,
                icon: <CoinMark coin={each} size={18} />,
                label: <>{each}{balances[each] === null ? null : <span className="qb-cbal num">{balances[each]}</span>}</>,
              }))}
              onValueChange={onCoin}
              value={coin}
            />
          </div>
          <div className="k-fg flt-g">
            <div className="flt-hd">
              <label className={clsx("k-flabel", styles.label)} htmlFor={field}>Amount</label>
              {balance === null ? null : (
                <span className="num flt-val qb-bal"><WalletIcon size={14} strokeWidth={2} /><span className="vh">Balance </span>{`${balance} ${coin}`}</span>
              )}
            </div>
            <div className="qb-in">
              <FieldInput
                aria-describedby={noteId}
                aria-invalid={low}
                autoComplete="off"
                className={styles.field}
                id={field}
                inputMode="decimal"
                num
                {...decimalFieldProps(onAmount)}
                placeholder="0"
                value={amount}
              />
              <span aria-hidden="true" className="qb-unit"><CoinMark coin={coin} size={20} />{coin}</span>
            </div>
          </div>
          {/* Shares of the balance: a tap writes that much of the pay coin into the field, which stays the amount each bolt spends. */}
          <Presets
            aria-label={`Share of your ${coin} to spend`}
            className={styles.presets}
            num
            onPick={(label) => {
              const picked = presets.find((preset) => preset.label === label)?.amount;
              if (picked) onAmount(picked);
            }}
            options={presets.map((preset) => ({
              value: preset.label,
              label: preset.label,
              "aria-label": presetSaid(preset, coin, amountsHidden),
              off: preset.amount === null,
            }))}
            value={presets.find((preset) => preset.amount !== null && Number(amount) === Number(preset.amount))?.label}
          />
          <p className={clsx("qb-msg", styles.note)} data-low={note?.low ? "" : undefined} id={noteId} role="status">
            {note ? <><AlertCircleIcon size={15} strokeWidth={2} />{note.text}</> : null}
          </p>
          {receipt ? (
            <div aria-label="Each buy" className="rf-rc qb-rc" role="group">
              {/* No USD price for the pay coin: the row is left out, never a bar that never fills. */}
              {receipt.each ? <div className="rf-tot"><span>Each buy</span><b className="num">{receipt.each}</b></div> : null}
              <div><span>Buys left</span><b className="num">{receipt.left}</b></div>
            </div>
          ) : null}
        </div>
        <div className="k-actions">
          <KitSheetClose className={kitSlots.primaryAction}><CheckIcon strokeWidth={2.2} />Done</KitSheetClose>
        </div>
      </KitSheetPopup>
    </KitSheet>
  );
}
