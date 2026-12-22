"use client";

import type { ReactNode } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { KitDialogHeader, KitDialogPopup } from "../../kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "../../kit/KitSheet.tsx";
import { CopyAddress } from "../../CopyAddress.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import styles from "./CoinNameControl.module.css";

/**
 * A coin's names beside its creator (`contracts/coin-names.ts`): the button
 * that buys one (a coin can hold many), and the name that stands for the coin,
 * its link copied in one press. The button opens the buying form
 * (`sale.children`) in a sheet on phones and a dialog on desktop. It comes
 * first, so a name that arrives late moves nothing; without `sale` (names are
 * closed) it goes.
 */
export function CoinNameControl({ live = null, sale = null }: Readonly<{
  live?: Readonly<{ name: string; /** The full link the name copies. */ url: string }> | null;
  sale?: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode; /** The coin's name is still being read: the same button, not yet pressable. */ pending?: boolean }> | null;
}>) {
  const phone = usePhoneLayout();
  return <>
    {sale ? <KitSheet open={sale.open} onOpenChange={sale.onOpenChange}>
      <KitSheetTrigger disabled={sale.pending} render={<KitButton variant="text" size="xs" />}>Get a name</KitSheetTrigger>
      {phone ? <KitSheetPopup>
        <KitSheetHeader title="Get a name" />
        {sale.children}
      </KitSheetPopup> : <KitDialogPopup>
        <KitDialogHeader title="Get a name" />
        {sale.children}
      </KitDialogPopup>}
    </KitSheet> : null}
    {live ? <span className={styles.link}><CopyAddress inline fullValueTip value={live.url} name={live.name} copyLabel="Copy coin link" /></span> : null}
  </>;
}
