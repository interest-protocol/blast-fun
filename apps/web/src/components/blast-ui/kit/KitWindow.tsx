"use client";

import type { ComponentProps, ReactNode } from "react";

import { usePhoneLayout } from "../use-shell-prefs.ts";
import { BackButton } from "../PageBack.tsx";
import { KitDialogHeader } from "./KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "./KitSheet.tsx";
import styles from "./KitWindow.module.css";

/** Takes Base UI `Dialog.Root` props. */
export const KitWindow = KitSheet;

/** Renders a `<button>`; pass `render` to open the window from a kit button. */
export const KitWindowTrigger = KitSheetTrigger;

type KitWindowPopupProps = Readonly<{
  title: ReactNode;
  /** One line under the title: a coin's price, what a review means. */
  sub?: ReactNode;
  /** On a step inside the window: returns to the step before it. */
  onBack?: () => void;
  /** On a desktop 520 px instead of 420 px. */
  wide?: boolean;
  className?: string;
  children: ReactNode;
}> & Pick<ComponentProps<typeof KitSheetPopup>, "id" | "initialFocus" | "finalFocus" | "onTop">;

/**
 * The window a control opens, everywhere: a bottom sheet on a phone, a centred dialog on a desktop.
 * One popup serves both, so what was typed, the focus and a payment survive a turn of the phone.
 */
export function KitWindowPopup({ title, sub, onBack, wide = false, children, ...popup }: KitWindowPopupProps) {
  const phone = usePhoneLayout();
  const line = sub === undefined ? undefined : <div className={styles.sub}>{sub}</div>;
  return (
    <KitSheetPopup {...popup} layout={phone ? "sheet" : "dialog"} wide={wide}>
      {phone
        ? <KitSheetHeader onBack={onBack} sub={line} title={title} />
        : <KitDialogHeader back={onBack && <BackButton onClick={onBack} />} sub={line} title={title} />}
      {children}
    </KitSheetPopup>
  );
}
