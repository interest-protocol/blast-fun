"use client";

import { focusModal } from "#web/components/ui-libraries/modal-focus.ts";
import { Dialog } from "@base-ui/react/dialog";
import clsx from "clsx";
import { createContext, use, useEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import { instantFeedback } from "../feedback-motion.ts";
import { springHome } from "../sheet-gesture-model.ts";
import { bindSheetGesture, springSheetHome } from "../sheet-gesture.ts";
import { liveTranslateY } from "../sheet-motion.ts";
import { BackIcon, CloseIcon } from "./icons-overlay.tsx";
import styles from "./KitSheet.module.css";
import scrimStyles from "./overlay-scrim.module.css";

/** kit.css's phone breakpoint: the pull-down only runs where the sheet is a phone sheet. */
const PHONE = "(max-width: 760px)";

function isPhone() {
  return window.matchMedia(PHONE).matches;
}

/**
 * kit.css slides `.k-sheet` and fades `.k-scrim` by `aria-hidden="true"`
 * (reduced motion: a short fade). Base UI renders the first frame as
 * `starting` and keeps the parts mounted while `ending`, so marking both
 * phases hidden plays the board's rise and fall.
 */
function hiddenWhile(state: Readonly<{ transitionStatus?: string }>) {
  return state.transitionStatus === "starting" || state.transitionStatus === "ending" ? true : undefined;
}

/** The root's actions, so the pull-down closes through Base UI and `onOpenChange` hears it like any dismissal. */
const SheetActions = createContext<RefObject<Dialog.Root.Actions | null> | null>(null);

/** A phone bottom sheet: modal, focus-trapped, closes on the scrim, Escape or a pull down. Takes Base UI `Dialog.Root` props. */
export function KitSheet({ actionsRef, ...props }: ComponentProps<typeof Dialog.Root>) {
  const own = useRef<Dialog.Root.Actions | null>(null);
  const actions = actionsRef ?? own;
  return (
    <SheetActions value={actions}>
      <Dialog.Root actionsRef={actions} {...props} />
    </SheetActions>
  );
}

/** Renders a `<button>`; pass `render` to open the sheet from a kit button. */
export const KitSheetTrigger = Dialog.Trigger;

/** Connect a separately mounted toolbar trigger to its sheet for focus restoration. */
export function useKitSheetHandle() {
  return useState(() => Dialog.createHandle())[0];
}

export type KitSheetHandle = ReturnType<typeof useKitSheetHandle>;

type KitSheetPopupProps = Readonly<{
  /** `.menu`: a list of rows edge to edge (8 px padding, no gap). */
  variant?: "menu";
  className?: string;
  /** The sheet's content after the handle: usually {@link KitSheetHeader}, a body and `.k-actions`. */
  children: ReactNode;
  /** Where it portals to; the Blast UI root by default. A sheet that must sit inside a screen's own layer passes it. */
  container?: ComponentProps<typeof Dialog.Portal>["container"];
}> &
  Pick<ComponentProps<typeof Dialog.Popup>, "id" | "aria-label" | "initialFocus" | "finalFocus">;

/**
 * The board's phone sheet: `.k-scrim` behind `.k-glass-thick.k-sheet` with
 * the `.k-grab` handle, portalled into the Blast UI root and pinned to the
 * viewport's bottom. On phones it follows a pull down (the shared
 * `sheet-gesture.ts`); a pull past half its height closes it and the kit's
 * own transition carries it out from where the finger left it.
 */
export function KitSheetPopup({ variant, className, children, container: own, ...popup }: KitSheetPopupProps) {
  const root = usePortalContainer();
  const container = own ?? root;
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  const [scrim, setScrim] = useState<HTMLElement | null>(null);
  const actions = use(SheetActions);

  useEffect(() => {
    if (sheet === null || scrim === null) return;
    return bindSheetGesture({
      sheet,
      scrim,
      enabled: isPhone,
      closing: () => sheet.getAttribute("aria-hidden") === "true",
      reduce: instantFeedback,
      close: () => {
        actions?.current?.close();
        requestAnimationFrame(() => {
          if (!sheet.isConnected) return;
          if (sheet.getAttribute("aria-hidden") === "true") {
            // Hand the drawn position back to kit.css, which transitions out from it.
            sheet.style.transform = "";
            scrim.style.opacity = "";
            return;
          }
          // An owner that keeps the sheet open: spring back from where the finger left it.
          springSheetHome(sheet, scrim, springHome(liveTranslateY(sheet), 0), instantFeedback());
        });
      },
    });
  }, [sheet, scrim, actions]);

  return (
    <Dialog.Portal container={container} ref={focusModal}>
      <Dialog.Backdrop
        className={clsx("k-scrim fixed", scrimStyles.scrim)}
        data-kit=""
        ref={setScrim}
        render={(attrs, state) => <div {...attrs} aria-hidden={hiddenWhile(state)} />}
      />
      <Dialog.Viewport className={styles.viewport} data-kit="">
        <Dialog.Popup
          {...popup}
          className={clsx("k-glass-thick k-sheet", variant, className)}
          ref={setSheet}
          render={(attrs, state) => <div {...attrs} aria-hidden={hiddenWhile(state)} />}
        >
          <span aria-hidden="true" className="k-grab" />
          {children}
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  );
}

type KitSheetHeaderProps = Readonly<{
  /** One word: "Deposit", "Filters". */
  title: ReactNode;
  /** A glyph before the title (`.qb-ttl`), 20 px, as the wallet sheets have. */
  icon?: ReactNode;
  /** The round button on the left closes the sheet; `back` draws it as a back chevron (a sheet opened from another). */
  back?: boolean;
  /** Its accessible name: "Close", or where back goes ("Back to wallet"). */
  closeLabel?: string;
  /** A control on the right (a `k-btn`), e.g. Reset. */
  end?: ReactNode;
}>;

/** The phone sheet head (`.k-head.rf-hd`): round close or back, centred title, optional action. */
export function KitSheetHeader({ title, icon, back = false, closeLabel = back ? "Back" : "Close", end }: KitSheetHeaderProps) {
  return (
    <div className="k-head rf-hd">
      <Dialog.Close aria-label={closeLabel} className="rf-x">
        {back ? <BackIcon weight="bold" /> : <CloseIcon weight="bold" />}
      </Dialog.Close>
      <div>
        <Dialog.Title className={clsx("k-title", icon !== undefined && ["qb-ttl", styles.title])}>
          {icon}
          {title}
        </Dialog.Title>
      </div>
      {end}
    </div>
  );
}

/** Closes the sheet from inside it, e.g. a Done button: pass `className="k-btn pri xl"`. Renders a `<button>`. */
export const KitSheetClose = Dialog.Close;
