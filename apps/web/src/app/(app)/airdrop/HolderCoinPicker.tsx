"use client";

import clsx from "clsx";

import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import type { WalletCoinView } from "#web/components/social/coins/coin-model.ts";
import { TokenPicker } from "#web/components/social/coins/TokenPicker.tsx";
import pickerStyles from "#web/components/social/coins/coins.module.css";
import { listHolderCoins } from "#web/lib/airdrop/holder-coins.ts";
import styles from "../_tools/WalletCoinPicker.module.css";

const NONE: readonly never[] = [];

/** Picks whose holders to pay: Swap's picker with only the coins whose holders Blast follows, each with how many hold it. */
export function HolderCoinPicker({ open, onClose, current, onChoose }: Readonly<{
  open: boolean;
  onClose: () => void;
  current: WalletCoinView | null;
  onChoose: (coin: WalletCoinView) => void;
}>) {
  return (
    <KitWindow open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <KitWindowPopup className={styles.picker} title="Pay holders of">
        <div className={clsx(pickerStyles.swapDialog, styles.body)}>
          {open ? <TokenPicker current={current} hidden={false} listCoins={listHolderCoins} onPick={(coin) => { onChoose(coin); onClose(); }} pins={NONE} purpose="holders" wallet={NONE} /> : null}
        </div>
      </KitWindowPopup>
    </KitWindow>
  );
}
