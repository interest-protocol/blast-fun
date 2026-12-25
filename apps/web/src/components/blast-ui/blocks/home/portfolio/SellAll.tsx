"use client";

import clsx from "clsx";
import type { ReactNode } from "react";

import { CoinsIcon } from "../../../Icons.tsx";
import { PAY_COIN_ICON, PAY_COINS, type PayCoin } from "../../../kit/icons-coin.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { Seg } from "../../../kit/Seg.tsx";
import { BackButton } from "../../../PageBack.tsx";
import styles from "./SellAll.module.css";

/** `value`: what the coins sell for now (`SellAllFor`); null while balances are hidden. */
export type SellAllOffer = Readonly<{
  value: ReactNode;
  /** The pointer, a finger or the keyboard reached the button. */
  onNear?: () => void;
}>;

/** " for ~$10,998": what the sale pays, never what the coins are worth. */
export function SellAllFor({ value }: Readonly<{ value: string }>) {
  return <span className={styles.worth}> for ~{value}</span>;
}

/**
 * Above your coins, across the whole list: noticed, never the hero (Jose, 2026-12-24). It says what you get, so
 * the trader knows before the press.
 */
export function SellAllButton({ value, onNear, phone = false, onOpen }: SellAllOffer & Readonly<{ phone?: boolean; onOpen: () => void }>) {
  return (
    <KitButton aria-haspopup={phone ? "dialog" : undefined} block className={clsx(styles.open, phone && styles.phone)} data-pf-io="sell-all" icon={<CoinsIcon />} onClick={onOpen} onFocus={onNear} onPointerEnter={onNear} size={phone ? "lg" : "md"}>
      <span>Sell all{value}</span>
    </KitButton>
  );
}

const PAYOUTS = PAY_COINS.map((coin) => ({
  value: coin,
  label: coin,
  // eslint-disable-next-line @next/next/no-img-element -- Local pay coin mark.
  icon: <img alt="" height={16} src={PAY_COIN_ICON[coin]} width={16} />,
}));

/** SUI or USDC: what every coin is sold into. */
export function SellAllPayout({ value, onChange, disabled }: Readonly<{ value: PayCoin; onChange?: (coin: PayCoin) => void; disabled?: boolean }>) {
  return <Seg aria-label="Sell all to" disabled={disabled} items={PAYOUTS} onValueChange={onChange} value={value} />;
}

/** The page's head: back to your coins, then "Sell all to" and what. */
export function SellAllHead({ phone = false, onBack, children }: Readonly<{ phone?: boolean; onBack: () => void; children: ReactNode }>) {
  return (
    <div className={clsx(styles.head, phone && styles.sheetHead)}>
      <BackButton aria-label="Back to your coins" onClick={onBack} />
      <h2>Sell all to</h2>
      {children}
    </div>
  );
}
