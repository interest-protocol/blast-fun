"use client";

import { focusModal } from "#web/components/ui-libraries/modal-focus.ts";
import { Dialog } from "@base-ui/react/dialog";
import clsx from "clsx";
import type { ComponentProps, ReactNode } from "react";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import { BackIcon, CloseIcon } from "./icons-overlay.tsx";
import scrimStyles from "./overlay-scrim.module.css";

/**
 * kit.css fades and scales `.k-dialog` and fades `.k-scrim` by
 * `aria-hidden="true"`. Base UI renders the first frame as `starting` and
 * keeps the parts mounted while `ending`, so marking both phases hidden plays
 * the board's entry and exit.
 */
function hiddenWhile(state: Readonly<{ transitionStatus?: string }>) {
  return state.transitionStatus === "starting" || state.transitionStatus === "ending" ? true : undefined;
}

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
  /** Board variants (`wsd`) or a screen's own spacing class. */
  className?: string;
  /** Usually {@link KitDialogHeader} and a body. */
  children: ReactNode;
}> &
  Pick<ComponentProps<typeof Dialog.Popup>, "id" | "aria-label" | "initialFocus" | "finalFocus">;

/**
 * The board's desktop dialog: `.k-scrim` behind `.k-glass-thick.k-dialog`,
 * portalled into the Blast UI root. kit.css centres it on the viewport.
 */
export function KitDialogPopup({ wide = false, solid = false, strongBackdrop = false, className, children, ...popup }: KitDialogPopupProps) {
  const container = usePortalContainer();
  return (
    <Dialog.Portal container={container} ref={focusModal}>
      <Dialog.Backdrop
        className={clsx("k-scrim fixed", strongBackdrop && "strong", scrimStyles.scrim)}
        data-kit=""
        render={(attrs, state) => <div {...attrs} aria-hidden={hiddenWhile(state)} />}
      />
      <Dialog.Popup
        {...popup}
        className={clsx("k-glass-thick", solid && "is-solid", "k-dialog", wide && "wide", className)}
        data-kit=""
        render={(attrs, state) => <div {...attrs} aria-hidden={hiddenWhile(state)} />}
      >
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  );
}

type KitDialogHeaderProps = Readonly<{
  /** One word: "Swap". Names the dialog. Leave it out when `children` fill the head; then add a hidden {@link KitDialogTitle}. */
  title?: ReactNode;
  /** A line under the title, e.g. the coin's price and change. */
  sub?: ReactNode;
  /** A {@link KitDialogBack} before the title, for a step inside the dialog. */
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
          {back}
          <div>
            <Dialog.Title className="k-title">{title}</Dialog.Title>
            {sub}
          </div>
        </div>
      )}
      <Dialog.Close aria-label={closeLabel} className="k-x">
        <CloseIcon />
      </Dialog.Close>
    </div>
  );
}

/** The back chevron (`.k-x.sw-back`) for {@link KitDialogHeader}'s `back`: returns to the dialog's previous step. */
export function KitDialogBack({ label = "Back", onClick }: Readonly<{ label?: string; onClick?: () => void }>) {
  return (
    <button aria-label={label} className="k-x sw-back" onClick={onClick} type="button">
      <BackIcon />
    </button>
  );
}

/** `h2.k-title`; `hidden` gives `h2.vh`, a name for assistive tech only (a head of tabs, as the wallet has). */
export function KitDialogTitle({ hidden = false, children }: Readonly<{ hidden?: boolean; children: ReactNode }>) {
  return <Dialog.Title className={hidden ? "vh" : "k-title"}>{children}</Dialog.Title>;
}

/** Closes the dialog from inside it, e.g. a Done button. Renders a `<button>`. */
export const KitDialogClose = Dialog.Close;
