"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { decimalFieldProps } from "#web/lib/decimal-input.ts";
import clsx from "clsx";
import { useContext, useEffect, useEffectEvent, useId, useState } from "react";

import { diagnosticMessage, publicErrorCopy } from "#web/lib/errors.ts";

import { DiagnosticText } from "../../../DiagnosticText.tsx";
import { ChipGroup } from "../../../kit/Chip.tsx";
import { FieldBox, FieldBoxInput } from "../../../kit/Field.tsx";
import { BOLT_PATH, PAY_COIN_ICON, type PayCoin } from "../../../kit/icons-coin.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { KitPopover, KitPopoverPopup, KitPopoverTitle, type KitPopoverTriggerProps } from "../../../kit/KitPopover.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { Switch } from "../../../kit/Switch.tsx";
import { ProfileAnchor } from "./profile-anchor.ts";
import styles from "./DesktopPreset.module.css";
import { keyShortcuts } from "./hotkeys.ts";
import { useLandFocus } from "./land-focus.ts";
import { customPresetAmount, presetSaid, type QuickPreset } from "../quick-preset.ts";

/** The trader's "Right-click to buy" choice and how to change it. */
export type RightClickBuy = Readonly<{ on: boolean; onChange: (on: boolean) => void }>;

export type DesktopPresetProps = Readonly<{
  /** The coin every ⚡ buy pays with, and every Sell pays out in. */
  pay: PayCoin;
  onPay: (coin: PayCoin) => void;
  /** The letter Home's board teaches for the pay switch; absent on every other page. */
  payKey?: string;
  /** Your balance of each pay coin as shown ("140.1"); null signed out (the switch names the coins alone). */
  balances: Readonly<Record<PayCoin, string>> | null;
  /** What one ⚡ press spends in the pay coin ("2"); null before one is set ("Set"). */
  amount: string | null;
  /** One-tap shares of the pay coin held (25, 50, 75%, Max), each with the amount it sets; null until the balance is read. */
  presets: readonly QuickPreset[];
  /** The trader hides amounts: presets are named by their share alone. */
  amountsHidden?: boolean;
  /** A preset, or the custom amount from Done or Enter (digits and a dot). */
  onAmount: (amount: string) => void;
  slippage: string;
  /** "0.5", "1", "3": shown with a % sign. */
  slippages: readonly string[];
  onSlippage: (slippage: string) => void;
  /** Whether a right-click on a coin presses its ⚡; null where there is no mouse, and then no switch shows. */
  rightClick?: RightClickBuy | null;
  dock?: KitPopoverTriggerProps;
  triggerId?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}>;

const PAY_COINS: readonly PayCoin[] = ["SUI", "USDC"];
const INVALID_AMOUNT_CODE = "invalid_preset_amount";
const INVALID_AMOUNT = diagnosticMessage(publicErrorCopy(INVALID_AMOUNT_CODE), { code: INVALID_AMOUNT_CODE });

/**
 * The pay key works inside the open popover too, where its chip shows: Home's own keys stay quiet while
 * a popover is open. Digits and separators still type into the amount field.
 */
function usePayKey(shown: boolean, popId: string, key: string | undefined, toggle: () => void): void {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.repeat || event.isComposing || event.defaultPrevented) return;
    if (!key || event.ctrlKey || event.metaKey || event.altKey || event.key.toUpperCase() !== key.toUpperCase()) return;
    // An amount character typed into a field is typing, whatever key the Preset is bound to.
    if (/^[0-9.,]$/.test(event.key) && event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]")) return;
    if (!(event.target instanceof Node) || !document.getElementById(popId)?.contains(event.target)) return;
    event.preventDefault();
    toggle();
  });
  useEffect(() => {
    if (!shown) return undefined;
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [shown]);
}

/**
 * Quick Buy Settings: what one ⚡ press spends and in which coin, set once and forgotten. It is
 * a preset, not a quick buy: its coin is also what every Sell pays out in, and its slippage covers
 * sells. Neutral on purpose, so pink stays on the ⚡ buttons that spend.
 */
export function DesktopPreset({ pay, onPay, payKey, balances, amount, presets, amountsHidden, onAmount, slippage, slippages, onSlippage, rightClick, dock, triggerId, open, onOpenChange }: DesktopPresetProps) {
  const profile = useContext(ProfileAnchor);
  const fromDock = dock && triggerId === dock.id;
  const [own, setOwn] = useState(false);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const slipId = useId();
  const payId = useId();
  const amountId = useId();
  const errorId = `${amountId}-error`;
  const popId = useId();
  const shown = open ?? own;
  // The board opens on the Custom field, ready to type.
  useLandFocus(shown, popId, ".lane-amt input");
  const updateDraft = (text: string) => {
    setDraft(text);
    setInvalid(false);
  };
  // A typed amount belongs to the coin it was typed in: switching coin clears it.
  const switchPay = (coin: PayCoin) => {
    updateDraft("");
    onPay(coin);
  };
  usePayKey(shown, popId, payKey, () => switchPay(PAY_COINS[(PAY_COINS.indexOf(pay) + 1) % PAY_COINS.length]!));
  const setOpen = (next: boolean) => {
    setOwn(next);
    if (!next) updateDraft("");
    onOpenChange?.(next);
  };
  const picked = draft ? "" : (presets.find((preset) => amount !== null && preset.amount !== null && parseFloat(preset.amount) === parseFloat(amount))?.label ?? "");
  // A set amount no preset matches shows in the field, so the popover always says what ⚡ spends.
  const custom = picked || amount === null || amountsHidden ? "Custom" : amount;
  const apply = () => {
    if (draft) {
      const amount = customPresetAmount(draft);
      if (amount === null) {
        setInvalid(true);
        return;
      }
      onAmount(amount);
    }
    setOpen(false);
  };
  return (
    <KitPopover handle={dock?.handle} triggerId={triggerId ?? null} onOpenChange={setOpen} open={shown}>
      <KitPopoverPopup anchor={fromDock ? undefined : profile} finalFocus={fromDock ? undefined : profile} className={clsx(kitSlots.lanePopup, styles.pop)} id={popId} placement={fromDock ? "above-end" : "below-end"}>
        <KitPopoverTitle>Quick Buy Settings</KitPopoverTitle>
        <div className={styles.group}>
          <span className={styles.label} id={payId}>Buy with, sell to</span>
          <Seg aria-keyshortcuts={payKey ? keyShortcuts(payKey) : undefined} aria-labelledby={payId} className={styles.paySegment} fit onValueChange={switchPay} size="sm" value={pay}
            items={PAY_COINS.map((coin) => {
              const balance = balances?.[coin];
              return {
                value: coin,
                // A local static icon at a fixed size.
                // eslint-disable-next-line @next/next/no-img-element
                icon: <img alt="" className={styles.payIcon} height={16} src={PAY_COIN_ICON[coin]} width={16} />,
                label: <span className={styles.payLabel}>{coin}{balance ? <span title={balance}>{balance}</span> : null}</span>,
                "aria-label": balance ? `${coin}, balance ${balance}` : coin,
                className: "num",
              };
            })} />
        </div>
        <div className={styles.group}>
          <span className={styles.label} id={amountId}>
            <svg aria-hidden="true" className={styles.labelBolt} fill="currentColor" viewBox="0 0 24 24"><path d={BOLT_PATH} /></svg>
            Buy amount
          </span>
          <ChipGroup aria-labelledby={amountId} className={styles.shares} num value={picked}
            onValueChange={(label) => {
              const preset = presets.find((each) => each.label === label)?.amount;
              if (!preset) return;
              onAmount(preset);
              setOpen(false);
            }}
            options={presets.map((preset) => ({
              value: preset.label, label: preset.label, disabled: preset.amount === null,
              "aria-label": presetSaid(preset, pay, amountsHidden),
            }))} />
          <FieldBox className={clsx(kitSlots.laneAmount, styles.amount)} element="div" num size="md">
            <svg aria-hidden="true" fill="currentColor" viewBox="0 0 24 24"><path d={BOLT_PATH} /></svg>
            <FieldBoxInput aria-describedby={invalid ? errorId : undefined} aria-invalid={invalid} aria-label={`Custom buy amount in ${pay}`} autoComplete="off" inputMode="decimal" placeholder={custom} value={draft}
              {...decimalFieldProps(updateDraft)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                apply();
              }} />
            {/* eslint-disable-next-line @next/next/no-img-element -- a local static icon at a fixed size */}
            <img alt={pay} className={styles.payIcon} height={16} src={PAY_COIN_ICON[pay]} width={16} />
          </FieldBox>
          {invalid ? (
            <p className={styles.error} id={errorId} role="alert"><DiagnosticText message={INVALID_AMOUNT} /></p>
          ) : null}
        </div>
        <div className="bb-sl">
          <span id={slipId}>Slippage</span>
          <ChipGroup aria-labelledby={slipId} className={styles.inline} num onValueChange={onSlippage} value={slippage}
            options={slippages.map((slip) => ({ value: slip, label: `${slip}%`, "aria-label": `Slippage ${slip}%` }))} />
        </div>
        <RightClickSwitch choice={rightClick} />
        <div className={clsx("k-actions", styles.actions)}>
          <KitButton onClick={apply} variant="primary">Done</KitButton>
        </div>
      </KitPopoverPopup>
    </KitPopover>
  );
}

function RightClickSwitch({ choice }: Readonly<{ choice: RightClickBuy | null | undefined }>) {
  const id = useId();
  if (!choice) return null;
  return (
    <div className="bb-sl">
      <span id={id}>Right-click to buy</span>
      <Switch aria-labelledby={id} checked={choice.on} onCheckedChange={choice.onChange} size="sm" />
    </div>
  );
}
