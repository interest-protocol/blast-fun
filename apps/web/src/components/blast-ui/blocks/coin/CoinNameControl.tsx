"use client";

import type { ReactNode } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { CopyValue } from "../../kit/CopyValue.tsx";
import { KitDialogHeader, KitDialogPopup } from "../../kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "../../kit/KitSheet.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";

/**
 * A coin's bought name beside its creator (`contracts/coin-names.ts`): the
 * link, copied in one press. Without one, Get a name opens the buying form
 * (`children`) in a sheet on phones and a dialog on desktop. The button holds
 * its place while the name is read, so a name arriving only swaps the words.
 */
export function CoinNameControl(props: Readonly<
  | { name: string; copyValue: string }
  | { name?: never; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode; /** The coin's name is still being read: the same button, not yet pressable. */ pending?: boolean }
>) {
  const phone = usePhoneLayout();
  if (props.name !== undefined) {
    const link = `blast.fun/coin/${props.name}`;
    return <CopyValue value={link} label="coin link" copyValue={props.copyValue}>{link}</CopyValue>;
  }
  return <KitSheet open={props.open} onOpenChange={props.onOpenChange}>
    <KitSheetTrigger disabled={props.pending} render={<KitButton variant="text" size="lg" />}>Get a name</KitSheetTrigger>
    {phone ? <KitSheetPopup>
      <KitSheetHeader title="Get a name" />
      {props.children}
    </KitSheetPopup> : <KitDialogPopup>
      <KitDialogHeader title="Get a name" />
      {props.children}
    </KitDialogPopup>}
  </KitSheet>;
}
