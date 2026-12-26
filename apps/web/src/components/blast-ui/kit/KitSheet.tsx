"use client";

import { focusModal } from "#web/components/ui-libraries/modal-focus.ts";
import { Dialog } from "@base-ui/react/dialog";
import { Menu } from "@base-ui/react/menu";
import clsx from "clsx";
import { createContext, use, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode, type RefObject } from "react";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import { instantFeedback } from "../feedback-motion.ts";
import { springHome } from "../sheet-gesture-model.ts";
import { bindSheetGesture, springSheetHome } from "../sheet-gesture.ts";
import { isTopSheet, openSheetLayer, privyDialogOwnsKey, removeSheetLayer } from "../sheet-layers.ts";
import { bindSheetViewport } from "../sheet-viewport.ts";
import { liveTranslateY } from "../sheet-motion.ts";
import { BackButton } from "../PageBack.tsx";
import { CloseIcon } from "../Icons.tsx";
import { pressMenuOnce } from "../menu-keys.ts";
import { dialogClasses, hiddenWhile } from "./dialog-parts.ts";
import { ignoreSecondTapIn } from "./double-tap.ts";
import styles from "./KitSheet.module.css";
import scrimStyles from "./overlay-scrim.module.css";

/** kit.css's phone breakpoint: the pull-down only runs where the sheet is a phone sheet. */
const PHONE = "(max-width: 760px)";

function isPhone() {
  return window.matchMedia(PHONE).matches;
}

type SheetActionsRef = RefObject<Readonly<{ close: () => void }> | null> | null;

/** Pull a phone sheet down to close it. */
function useSheetPull({ sheet, scrim, actions, disabled = false }: Readonly<{
  sheet: HTMLElement | null;
  scrim: HTMLElement | null;
  actions: SheetActionsRef;
  disabled?: boolean;
}>) {
  useEffect(() => {
    if (disabled || sheet === null || scrim === null) return;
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
  }, [disabled, sheet, scrim, actions]);
}

/** The window joins the stack of the page's sheets while it is open: drawn on top, with Escape and Tab its own. */
function OnTop({ open, sheet, backdrop, actions }: Readonly<{
  open: boolean;
  sheet: HTMLElement | null;
  backdrop: HTMLElement | null;
  actions: SheetActionsRef;
}>) {
  useLayoutEffect(() => {
    if (!open || !sheet?.parentElement || !backdrop) return;
    openSheetLayer({ scrim: sheet.parentElement, backdrop, sheet, returns: [] });
    // With the focus on a message, or gone with a field that went busy, every open window would hear the key.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || sheet.contains(event.target as Node) || !isTopSheet(sheet) || privyDialogOwnsKey(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      actions?.current?.close();
    };
    document.addEventListener("keydown", onEscape, true);
    return () => {
      document.removeEventListener("keydown", onEscape, true);
      removeSheetLayer(sheet);
    };
  }, [open, sheet, backdrop, actions]);
  return null;
}

/** The root's actions, so the pull-down closes through Base UI and `onOpenChange` hears it like any dismissal. */
const SheetActions = createContext<SheetActionsRef>(null);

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
  /** `KitWindow` only: one popup for both screens. Switching keeps the active field and selection. */
  layout?: "sheet" | "dialog";
  /** The dialog at 520 px instead of 420 px. */
  wide?: boolean;
  /** For a window that a message opens: it stands over whatever window is open already (the phone's Trade, Swap). */
  onTop?: boolean;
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
export function KitSheetPopup({ variant, layout, wide, onTop = false, className, children, container: own, ...popup }: KitSheetPopupProps) {
  const desktop = layout === "dialog";
  const root = usePortalContainer();
  const container = own ?? root;
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  const [scrim, setScrim] = useState<HTMLElement | null>(null);
  const actions = use(SheetActions);
  const drawn = useRef(layout);

  useEffect(() => {
    // The first drawing leaves the focus to `initialFocus`, which stays away once it is anywhere inside.
    if (drawn.current === layout) return;
    drawn.current = layout;
    // Switching headers removes a focused Close button. Keep focus in the modal.
    if (sheet?.hasAttribute("data-open") && document.activeElement === document.body) {
      sheet.focus({ preventScroll: true });
    }
  }, [layout, sheet]);

  useSheetPull({ sheet, scrim, actions, disabled: desktop });

  return (
    <Dialog.Portal container={container} ref={focusModal}>
      <Dialog.Backdrop
        className={clsx("k-scrim fixed", scrimStyles.scrim)}
        data-kit=""
        ref={setScrim}
        render={(attrs, state) => <div {...attrs} aria-hidden={hiddenWhile(state)} />}
      />
      <Dialog.Viewport className={styles.viewport} data-kit="" ref={followVisualViewport}>
        <Dialog.Popup
          {...popup}
          className={desktop
            ? dialogClasses({ wide, className: clsx(styles.dialog, className) })
            : clsx("k-glass-thick k-sheet", variant, className)}
          ref={setSheet}
          render={({ children: content, ...attrs }, state) => <div {...attrs} aria-hidden={hiddenWhile(state)}>
            {content}
            {onTop ? <OnTop actions={actions} backdrop={scrim} open={state.open} sheet={sheet} /> : null}
          </div>}
        >
          {!desktop && <span aria-hidden="true" className="k-grab" />}
          {children}
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  );
}

function followVisualViewport(node: HTMLDivElement | null) {
  if (node && window.visualViewport) return bindSheetViewport(node, window.visualViewport);
}

const MENU_SHEET = ".k-sheet.menu[role=menu]";

/**
 * A phone menu drawn as the bottom sheet, for a list of places and settings: the scrim, handle and
 * pull-down of {@link KitSheet} with a menu's roles and arrow keys. Takes Base UI `Menu.Root` props; open
 * it with a `BlastMenuTrigger` and fill {@link KitMenuSheetPopup} with menu rows.
 */
export function KitMenuSheet({ actionsRef, ...props }: ComponentProps<typeof Menu.Root>) {
  const own = useRef<Menu.Root.Actions | null>(null);
  const actions = actionsRef ?? own;
  // The sheet rises over whatever opened it: the bottom bar's tab, or Back in a sheet of its own.
  useEffect(() => ignoreSecondTapIn(MENU_SHEET), []);
  return (
    <SheetActions value={actions}>
      <Menu.Root actionsRef={actions} {...props} />
    </SheetActions>
  );
}

export function KitMenuSheetPopup({ className, children, ...popup }: Readonly<{
  className?: string;
  children: ReactNode;
}> & Pick<ComponentProps<typeof Menu.Popup>, "aria-label" | "aria-describedby">) {
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  const [scrim, setScrim] = useState<HTMLElement | null>(null);
  useSheetPull({ sheet, scrim, actions: use(SheetActions) });
  return (
    <Menu.Portal container={usePortalContainer()} ref={focusModal}>
      <Menu.Backdrop
        className={clsx("k-scrim fixed", scrimStyles.scrim)}
        data-kit=""
        ref={setScrim}
        render={(attrs, state) => <div {...attrs} aria-hidden={hiddenWhile(state)} />}
      />
      <Menu.Positioner className={styles.menuPlace}>
        <Menu.Popup
          {...popup}
          className={clsx("k-glass-thick k-sheet menu", styles.menuSheet, className)}
          data-kit=""
          onClickCapture={holdHeight}
          onKeyDownCapture={pressMenuOnce}
          ref={setSheet}
          // A menu takes focus on its first frame, which a hidden sheet cannot: only the way out hides it,
          // and `inert` keeps a quick Enter from choosing a row that is leaving.
          render={(attrs, state) => {
            const leaving = !state.open && state.transitionStatus === "ending";
            return <div {...attrs} inert={leaving} aria-hidden={leaving || undefined} />;
          }}
        >
          <span aria-hidden="true" className="k-grab" />
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

/**
 * The sheet stands on the bottom edge, so a row that unfolds would push itself up the screen as it is
 * tapped. Hold the sheet's height instead: the row stays, its content opens below and the rest scrolls.
 */
function holdHeight({ currentTarget: sheet, target }: MouseEvent<HTMLElement>) {
  const row = target instanceof Element ? target.closest("[aria-expanded]") : null;
  if (row === null) return;
  // A sheet that already scrolls is as tall as the screen lets it be: there is nothing to hold.
  const hold = row.getAttribute("aria-expanded") === "false" && sheet.scrollHeight <= sheet.clientHeight;
  sheet.style.setProperty("--sheet-hold", hold ? sheet.offsetHeight + "px" : "");
}

type KitSheetHeaderProps = Readonly<{
  /** One word: "Deposit", "Filters". */
  title: ReactNode;
  /** One line under the title. */
  sub?: ReactNode;
  /** A glyph before the title (`.qb-ttl`), 20 px, as the wallet sheets have. */
  icon?: ReactNode;
  /** The button on the left closes the sheet; `back` draws it as the one way back (a sheet opened from another). */
  back?: boolean;
  /** A step inside the sheet: the left button returns to the step before it, and Close moves to the right. */
  onBack?: () => void;
  /** Its accessible name: "Close", or where back goes ("Back to wallet"). */
  closeLabel?: string;
  /** A control on the right (a `k-btn`), e.g. Reset. */
  end?: ReactNode;
}>;

/** The phone sheet head (`.k-head.rf-hd`): round close or back, centred title, optional action. */
export function KitSheetHeader({ title, sub, icon, back = false, onBack, closeLabel = back ? "Back" : "Close", end }: KitSheetHeaderProps) {
  const close = back
    ? <Dialog.Close render={<BackButton aria-label={closeLabel} className={styles.back} />} />
    : <Dialog.Close aria-label={closeLabel} className={clsx("rf-x", onBack && styles.endClose)}><CloseIcon size={18} strokeWidth={2.2} /></Dialog.Close>;
  return (
    <div className={clsx("k-head rf-hd", sub !== undefined && styles.tall, end === undefined && styles.round)}>
      {onBack ? <BackButton className={styles.back} onClick={onBack} /> : close}
      <div>
        <Dialog.Title className={clsx("k-title", icon !== undefined && ["qb-ttl", styles.title])}>
          {icon}
          {title}
        </Dialog.Title>
        {sub}
      </div>
      {onBack ? close : end}
    </div>
  );
}

/** Closes the sheet from inside it, e.g. a Done button: pass `className="k-btn pri xl"`. Renders a `<button>`. */
export const KitSheetClose = Dialog.Close;
