"use client";

import { focusModal } from "#web/components/ui-libraries/modal-focus.ts";
import { Menu } from "@base-ui/react/menu";
import clsx from "clsx";
import { useLayoutEffect, useState, type CSSProperties, type ReactNode } from "react";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";

import { pressMenuOnce, preventMenuTypeahead } from "./menu-keys.ts";
import menuStyles from "./BlastMenu.module.css";
import type { BlastMenuPlacement } from "./menu-placement.ts";
import { closeMenuMotion, menuMotionMode, openMenuMotion } from "./menu-motion";
import { usePhoneLayout } from "./use-shell-prefs";

export type { BlastMenuPlacement } from "./menu-placement.ts";

/**
 * A menu on base-ui's `Menu` (OA-28 M2b) with the gate's version 5 look and
 * motion: the rail's More, a sale's Share and the pickers of a form.
 *
 * **base-ui owns** the menu's semantics (`role="menu"`/`"menuitem"`, the
 * trigger's `aria-haspopup`/`aria-expanded`/`aria-controls`), the arrow keys
 * (wrapping), Home and End, Escape (focus back to the trigger, with its
 * ring), a press outside, Tab out (to what follows the trigger), an item's
 * press closing the menu, the portal into the Blast UI root, and placement
 * beside the trigger (flip, and 8px inside the viewport).
 *
 * **The gate decides the rest** (`blast-feel-preview-oa36.html`'s
 * `openMenu`/`closeMenu`):
 * - It opens on the **click**, as the gate's `data-act` handler does, not on
 *   the press (base-ui's default for a mouse): the Feel layer reads
 *   `aria-expanded` as the click arrives and glides open or shut by it.
 * - Every opening focuses the first item, so the first ArrowDown moves to the
 *   second; the keyboard's row is the `:focus-visible` one (the gate's
 *   `.mitem:focus-visible`), and the pointer's is CSS `:hover`
 *   (`highlightItemOnHover={false}`: hovering does not move focus).
 * - No typeahead: the gate's menus answer only the arrows and Escape.
 * - It is not modal: the page scrolls and takes presses while it is open, and
 *   a press outside closes it and still lands. A phone's docked menu is the
 *   exception: it sits over a scrim (`Menu.Backdrop`), so a press outside only
 *   closes it, as a sheet's scrim does.
 * - Motion is `menu-motion.ts`: grows from its trigger on desktop and for
 *   anchored menus; sheets rise from the bottom on phones. Reduced motion
 *   fades in place. A menu still
 *   closing is caught when its trigger is pressed again (base-ui keeps the
 *   popup while its exit runs and reopens it; the exit is cancelled).
 *
 * Its trigger is a `BlastMenuTrigger`, given as `trigger`.
 */

/** A menu opened inside a sheet: the sheet already dims the page. */
function markOverSheet(backdrop: HTMLElement | null) {
  backdrop?.toggleAttribute("data-over-sheet", document.querySelector("[data-sheet-scrim]:not([data-closing])") !== null);
}

/**
 * A menu's trigger: base-ui's `Menu.Trigger`, opening on the click instead of
 * the press (the gate's timing, and the Feel layer's expand/collapse cue,
 * which reads `aria-expanded` as the click arrives). Pressing it while its
 * menu closes opens it again.
 */
export function BlastMenuTrigger({ onMouseDown, onPointerDown, ...props }: Menu.Trigger.Props) {
  // The trigger learns its state from the menu once the page is the browser's; the server's HTML still says it is closed.
  const closedOnServer = useHydrated() ? null : { "aria-expanded": false };
  return (
    <Menu.Trigger
      {...closedOnServer}
      {...props}
      onMouseDown={(event) => {
        onMouseDown?.(event);
        event.preventBaseUIHandler();
      }}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        event.preventBaseUIHandler();
      }}
    />
  );
}

export const BlastMenuItem = Menu.Item;
export const BlastMenuSeparator = Menu.Separator;
export const BlastMenuLinkItem = Menu.LinkItem;
export const BlastMenuRadioGroup = Menu.RadioGroup;
export const BlastMenuRadioItem = Menu.RadioItem;

export function BlastMenu({
  actionsRef,
  trigger,
  anchored = false,
  label,
  describedBy,
  id,
  className,
  placement,
  finalFocus,
  onOpenChange,
  surface,
  children,
}: Readonly<{
  actionsRef?: Menu.Root.Props["actionsRef"];
  /** The control that opens it (a `BlastMenuTrigger`). */
  trigger: ReactNode;
  /** Keep the popup beside its trigger on phones instead of docking it as a sheet. */
  anchored?: boolean;
  /** The menu's accessible name (`aria-label`). */
  label: string;
  describedBy?: string;
  id?: string;
  /** The menu box's classes. */
  className: string;
  placement: () => BlastMenuPlacement;
  finalFocus?: Menu.Popup.Props["finalFocus"];
  onOpenChange?: (open: boolean) => void;
  /** `kit`: Home's menu: the shared thick glass with the kit popover's corners and inset, and kit.css row styles; put `mm-i` on its rows. */
  surface?: "kit";
  children: ReactNode;
}>) {
  const container = usePortalContainer();
  const [open, setOpen] = useState(false);
  const docked = usePhoneLayout() && !anchored;
  const [triggerId, setTriggerId] = useState<string | null>(null);
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);

  // The gate's openMenu / closeMenu, each time the menu opens or closes (a reopening while it closes included).
  useLayoutEffect(() => {
    if (popup === null) return;
    const mode = menuMotionMode();
    const motion = anchored ? { ...mode, phone: false } : mode;
    if (!open) {
      closeMenuMotion(popup, motion);
      return;
    }
    openMenuMotion(popup, motion);
    popup.querySelector<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')?.focus({ preventScroll: true });
  }, [anchored, open, popup]);

  const at = placement();
  const offset = at.sideOffset;
  return (
    <Menu.Root
      actionsRef={actionsRef}
      highlightItemOnHover={false}
      modal={false}
      onOpenChange={(next, details) => {
        setOpen(next);
        if (next) setTriggerId(details.trigger?.id ?? null);
        onOpenChange?.(next);
      }}
      open={open}
      triggerId={triggerId}
    >
      {trigger}
      <Menu.Portal container={container} ref={docked ? focusModal : undefined}>
        {/* A docked phone menu is a sheet: it dims the page behind it as the other sheets do (hidden beside its trigger and on wider screens). */}
        {anchored ? null : <Menu.Backdrop className={menuStyles.backdrop} ref={markOverSheet} />}
        <Menu.Positioner
          align={at.align}
          alignOffset={at.alignOffset ?? 0}
          className={menuStyles.positioner}
          data-anchored={anchored || undefined}
          collisionAvoidance={at.avoid === "flip" ? { side: "flip", align: "shift", fallbackAxisSide: "none" } : { side: "shift", align: "shift", fallbackAxisSide: "none" }}
          collisionPadding={8}
          positionMethod="fixed"
          side={at.side}
          sideOffset={typeof offset === "number" ? offset : (data) => offset(data.side as "top" | "bottom" | "right" | "left")}
        >
          <Menu.Popup
            aria-label={label}
            aria-describedby={describedBy}
            // The menu is named by its label, not by its trigger.
            aria-labelledby={undefined}
            className={clsx("k-glass-thick", surface === "kit" && menuStyles.kit, className, menuStyles.popup)}
            data-kit={surface === "kit" ? "" : undefined}
            id={id}
            finalFocus={finalFocus}
            onKeyDown={preventMenuTypeahead}
            onKeyDownCapture={pressMenuOnce}
            ref={setPopup}
            style={{ "--menu-ox": at.originX } as CSSProperties}
          >
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
