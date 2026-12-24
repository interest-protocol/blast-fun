"use client";

import { focusModal } from "#web/components/ui-libraries/modal-focus.ts";
import { Dialog } from "@base-ui/react/dialog";
import clsx from "clsx";
import { useState, type ComponentProps, type ReactNode } from "react";

import { PortalHost, usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import { dialogClasses, hiddenWhile } from "./dialog-parts.ts";
import { CloseIcon } from "../Icons.tsx";
import styles from "./KitDialog.module.css";
import scrimStyles from "./overlay-scrim.module.css";

/** A desktop modal (Swap, Wallet): focus-trapped, closes on the scrim and Escape. Takes Base UI `Dialog.Root` props. */
export const KitDialog = Dialog.Root;

/** Renders a `<button>`; pass `render` to open the dialog from a kit button. */
export const KitDialogTrigger = Dialog.Trigger;

type KitDialogPopupProps = Readonly<{
  /** `.wide`: 520 px instead of 420 px. */
  wide?: boolean;
  /** `.is-solid`, the raised fill with no blur. Leave it off: dialogs are glass (Jose, 2026-12-08). */
  solid?: boolean;
  /** A darker backdrop for dialogs that need more separation from the page. */
  strongBackdrop?: boolean;
  /** A custom visual layer under the popup. The modal still intercepts every background press. */
  backdrop?: Readonly<{ className: string; children: ReactNode }>;
  /** Board variants (`wsd`) or a screen's own spacing class. */
  className?: string;
  /** Usually {@link KitDialogHeader} and a body. */
  children: ReactNode;
}> &
  Pick<ComponentProps<typeof Dialog.Popup>, "id" | "aria-label" | "initialFocus" | "finalFocus" | "ref">;

/**
 * The board's desktop dialog: `.k-scrim` behind `.k-glass-thick.k-dialog`,
 * portalled into the Blast UI root. kit.css centres it on the viewport.
 */
export function KitDialogPopup({ wide = false, solid = false, strongBackdrop = false, backdrop, className, children, ...popup }: KitDialogPopupProps) {
  const container = usePortalContainer();
  return (
    <Dialog.Portal container={container} ref={focusModal}>
      <Dialog.Backdrop
        className={backdrop?.className ?? clsx("k-scrim fixed", strongBackdrop && "strong", scrimStyles.scrim)}
        data-kit=""
        render={(attrs, state) => <div {...attrs} aria-hidden={hiddenWhile(state)} />}
      >{backdrop?.children}</Dialog.Backdrop>
      <Dialog.Popup
        {...popup}
        className={dialogClasses({ solid, wide, className })}
        data-kit=""
        render={(attrs, state) => <div {...attrs} aria-hidden={hiddenWhile(state)} />}
      >
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  );
}

/**
 * A dialog that takes the whole window: a view of its own over the page, such as the board. It has no scrim, for nothing of
 * the page is left to dim, and it only fades. The settings, menus and sheets it opens stand in it, so none of them can end
 * up behind it. Toasts stand above it all.
 */
export function KitScreenPopup({ children, ...popup }: Pick<KitDialogPopupProps, "aria-label" | "children" | "initialFocus" | "ref">) {
  const container = usePortalContainer();
  const [host, setHost] = useState<HTMLElement | null>(null);
  return (
    <Dialog.Portal container={container} ref={focusModal}>
      <Dialog.Popup {...popup} className={styles.screen} data-kit="">
        <PortalHost value={host}>{children}</PortalHost>
        <div ref={setHost} />
      </Dialog.Popup>
    </Dialog.Portal>
  );
}

type KitDialogHeaderProps = Readonly<{
  /** One word: "Swap". Names the dialog. Leave it out when `children` fill the head; then add a hidden {@link KitDialogTitle}. */
  title?: ReactNode;
  /** A line under the title, e.g. the coin's price and change. */
  sub?: ReactNode;
  /** A `BackButton` (`PageBack.tsx`) before the title, for a step inside the dialog. */
  back?: ReactNode;
  closeLabel?: string;
  /** Board head variants (`ws-hd`) or a screen's own spacing class. */
  className?: string;
  /** The head's own content instead of the title, e.g. the wallet's tabs. */
  children?: ReactNode;
}>;

/** The dialog head (`.k-head`): title (with optional back and sub line) or custom content, then the round close (`.k-x`). */
export function KitDialogHeader({ title, sub, back, closeLabel = "Close", className, children }: KitDialogHeaderProps) {
  return (
    <div className={clsx("k-head", className)}>
      {children ?? (
        <div className="sw-hd">
          {back && <div className={styles.back}>{back}</div>}
          <div>
            <Dialog.Title className="k-title">{title}</Dialog.Title>
            {sub}
          </div>
        </div>
      )}
      <Dialog.Close aria-label={closeLabel} className="k-x">
        <CloseIcon size={18} />
      </Dialog.Close>
    </div>
  );
}

/** `h2.k-title`; `hidden` gives `h2.vh`, a name for assistive tech only (a head of tabs, as the wallet has). */
export function KitDialogTitle({ hidden = false, children }: Readonly<{ hidden?: boolean; children: ReactNode }>) {
  return <Dialog.Title className={hidden ? "vh" : "k-title"}>{children}</Dialog.Title>;
}

/** Closes the dialog from inside it, e.g. a Done button. Renders a `<button>`. */
export const KitDialogClose = Dialog.Close;
