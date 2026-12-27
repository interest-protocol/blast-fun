"use client";

import clsx from "clsx";
import { useRef, type ReactNode } from "react";

import { NextIcon, PreviousIcon } from "#web/components/blast-ui/Icons.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";

import { useOpenSignIn } from "../SignInGate.tsx";
import { ItemDetail, type DetailProps } from "./BoardDetail.tsx";
import { BoardTable, type TableProps } from "./BoardTable.tsx";
import { KIND_NAMES, placeOf } from "./board-model.ts";
import styles from "./board.module.css";
import type { CoinSwitch } from "./coin-switch.ts";
import { CoinList } from "./CoinSwitcher.tsx";

/** What the sheet over the list shows: the pressed item, a coin picked by its name, or the coins to pick from. */
export type PhoneSheet = "item" | "coin" | "coins" | null;

type PhoneProps = Readonly<{
  table: TableProps;
  detail: DetailProps;
  switching: CoinSwitch;
  sheet: PhoneSheet;
  /** The pressed item is still there. Its sheet goes with it: a cancelled order leaves the list under it. */
  live: boolean;
  onSheet: (sheet: PhoneSheet) => void;
  onWallet: (tab: "deposit" | "withdraw") => void;
  card: ReactNode;
  /** Over the list: what everything is worth, and where the money is. */
  children: ReactNode;
  /** The wallet has nothing: no list, and no buttons beside the first ones. */
  empty: boolean;
}>;

type StepProps = Readonly<{ held: boolean; onStep: (by: 1 | -1) => void }>;
const Steps = ({ held, onStep }: StepProps) => <>
  <IconButton aria-label="Previous" disabled={held} onClick={() => onStep(-1)} size="md" tone="raised"><PreviousIcon size={20} /></IconButton>
  <IconButton aria-label="Next" disabled={held} onClick={() => onStep(1)} size="md" tone="raised"><NextIcon size={20} /></IconButton>
</>;

/** What the sheet shows, and its place in the list. */
const ItemTitle = ({ item, place }: Readonly<{ item: PhoneProps["detail"]["item"]; place: string | null }>) =>
  <>{item ? KIND_NAMES[item.kind] : "Not in your wallet"}{place ? <small className={clsx("num", styles.at)}>{place}</small> : null}</>;

/** The board on a phone: the one list, each row's chart and actions in a sheet over it, and the ways to start something new in the thumb's reach. */
export function PhoneBoard({ table, detail, switching, sheet, live, onSheet, onWallet, card, empty, children }: PhoneProps) {
  const signIn = useOpenSignIn();
  const input = useRef<HTMLInputElement>(null);
  const { item, row, held, onStep, onSwap, onOrder } = detail;
  const { shown } = table.view;
  if (table.guest) return <div className={styles.phone}>
    <div className="k-card m">{card}</div>
    <div className={styles.reach} data-second-bar=""><KitButton block onClick={signIn} size="xl" variant="primary">Sign in</KitButton></div>
  </div>;
  const place = row && placeOf(shown, row);
  const listing = sheet === "coins";
  // A press that opens a window takes the sheet away first, so there is one sheet at a time.
  const away = <T extends unknown[]>(act: (...args: T) => void) => (...args: T) => { onSheet(null); act(...args); };
  return <div className={styles.phone}>
    {children}
    {empty ? null : <BoardTable {...table} onPick={(next) => { table.onPick(next); if (!held) onSheet("item"); }} />}
    {empty ? null : <div className={clsx(styles.reach, styles.new)} data-second-bar="">
      <KitButton disabled={held} onClick={onSwap} variant="primary">Swap</KitButton>
      <KitButton disabled={held} onClick={() => onWallet("deposit")}>Deposit</KitButton>
      <KitButton disabled={held} onClick={() => onWallet("withdraw")}>Withdraw</KitButton>
    </div>}
    <KitWindow onOpenChange={(open) => { if (!open) onSheet(null); }} open={sheet === "item" ? live : sheet !== null}>
      <KitWindowPopup onBack={listing ? () => onSheet(live ? "item" : "coin") : undefined} title={listing ? "Choose a coin" : <ItemTitle item={item} place={place} />}>
        {listing ? <CoinList {...switching} focus={false} input={input} /> : <div className={styles.told}>
          <ItemDetail {...detail} onBuy={away(detail.onBuy)} onOrder={away(onOrder)} onSell={away(detail.onSell)} onSwap={away(onSwap)}
            // A pull on the chart moves the chart; anywhere else it takes the sheet down.
            chart={<div className="no-drag">{card}</div>}
            steps={place ? <Steps held={held} onStep={onStep} /> : null} />
        </div>}
      </KitWindowPopup>
    </KitWindow>
  </div>;
}
