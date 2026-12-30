"use client";

import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import clsx from "clsx";
import { RouteLink as Link } from "../NavigationLink.tsx";
import { useId, useRef, useState, type ComponentProps, type HTMLAttributes, type ReactNode } from "react";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import { CheckIcon, CloseIcon } from "../Icons.tsx";
import { pressMenuOnce } from "../menu-keys.ts";
import { PopoverSurface } from "../Popover.tsx";
import styles from "./KitPopover.module.css";
import { overlayAnchor } from "./overlay-anchor.ts";

/**
 * Which trigger corner the popup grows from, as the board's `.k-pop` classes
 * name them: under the trigger, right edges aligned (the default, `.k-pop`),
 * or left edges aligned (`from-tl`); above it (`from-br`, `from-bl`).
 * The rail's More menu opens to the trigger's right through its `mm` class.
 */
export type KitPopPlacement = "below-end" | "below-start" | "above-end" | "above-start";

const PLACEMENT: Record<KitPopPlacement, string | undefined> = {
  "below-end": undefined,
  "below-start": "from-tl",
  "above-end": "from-br",
  "above-start": "from-bl",
};

type SurfaceProps = Readonly<{
  placement?: KitPopPlacement;
  /** `.is-solid`: the raised fill with no blur. Leave it off: opened surfaces are glass (Jose, 2026-12-08). */
  solid?: boolean;
  /** The board's width and spacing variants: `am`, `mm`, `wal`, `lane-pop`, `lane-pop sm`, `tb-pop`, `ky-pop`, `sr-pop`. */
  className?: string;
  children: ReactNode;
}> &
  Pick<HTMLAttributes<HTMLDivElement>, "aria-label" | "aria-labelledby" | "id">;

type PopoverSurfaceProps = SurfaceProps &
  Readonly<{
    /**
     * What takes focus on open; Base UI's default is the popup's first tabbable control. Pass a
     * ref, or `false` to leave focus on the trigger. (A menu has no such prop: Base UI focuses
     * its first row on a keyboard open and the popup itself on a pointer open.)
     */
    anchor?: ComponentProps<typeof Popover.Positioner>["anchor"];
    initialFocus?: ComponentProps<typeof Popover.Popup>["initialFocus"];
    finalFocus?: ComponentProps<typeof Popover.Popup>["finalFocus"];
  }>;

function surfaceClass({ placement = "below-end", solid = false, className }: SurfaceProps) {
  return clsx("k-glass-thick", solid && "is-solid", "k-pop", PLACEMENT[placement], className);
}

/**
 * kit.css runs `k-pop-out` on `.k-pop[aria-hidden="true"]`; Base UI keeps the
 * popup mounted until that animation ends, so the exit plays as on the board.
 */
function exitHidden(state: Readonly<{ transitionStatus?: string }>) {
  return state.transitionStatus === "ending" ? true : undefined;
}

/** A popover (Wallet, Sound, Filters): non-modal, closes on outside press and Escape. */
export const KitPopover = Popover.Root;

/** Renders a `<button>`; pass `render` to use a kit button as the trigger. */
export const KitPopoverTrigger = Popover.Trigger;

/** A trigger outside the popover tree, also addressable by a keyboard shortcut. */
export function useKitPopoverTrigger() {
  const id = useId();
  const [handle] = useState(() => Popover.createHandle());
  const ref = useRef<HTMLButtonElement>(null);
  return { id, handle, ref };
}

export type KitPopoverTriggerProps = ReturnType<typeof useKitPopoverTrigger>;

/**
 * Anchor a short note to a value. Rich content needs its own accessible name. `side="bottom"` keeps
 * a figure above its trigger in view while its note is read.
 */
export function KitPopoverNote({ children, label, side = "top", align = "end" }: Readonly<({ children: string; label?: never } | { children: ReactNode; label: string }) & { side?: "top" | "bottom"; align?: "start" | "end" }>) {
  return (
    <PopoverSurface
      positioner={{ side, align, sideOffset: 8, collisionPadding: 16, className: styles.layer }}
      popup={{ "aria-label": label ?? children, className: styles.note }}
    >
      {children}
    </PopoverSurface>
  );
}

/** Tall panels that can flip or slide at the viewport edge. Keep scrolling inside the body. */
export function KitPopoverPanel({ title, end, children, beside = false, sideOffset = 8, anchor, className }: Readonly<{ anchor?: ComponentProps<typeof Popover.Positioner>["anchor"]; sideOffset?: number; className?: string; beside?: boolean; title: string; end?: ReactNode; children: ReactNode }>) {
  const panel = useRef<HTMLDivElement>(null);
  const heading = useId();
  return (
    <PopoverSurface
      positioner={{
        side: beside ? "right" : "bottom", align: beside ? "start" : "end",
        collisionAvoidance: beside ? { side: "flip", align: "shift", fallbackAxisSide: "none" } : undefined,
        anchor, sideOffset, collisionPadding: 12, className: styles.panelLayer,
      }}
      popup={{ className: clsx(styles.panel, className), ref: panel, initialFocus: panel }}
    >
      <div className={styles.head}><KitPopoverTitle id={heading}>{title}</KitPopoverTitle>{end}<KitPopoverClose /></div>
      {children}
    </PopoverSurface>
  );
}

/**
 * The board's `.k-pop` surface: portalled into the Blast UI root and laid
 * over the trigger's box, so kit.css's own offsets (`top: calc(100% + 8px);
 * right: 0` and the `from-*` corners) place it as on the board.
 */
export function KitPopoverPopup(props: PopoverSurfaceProps) {
  const container = usePortalContainer();
  const { children, id, initialFocus, finalFocus, "aria-label": label, "aria-labelledby": labelledBy } = props;
  return (
    <Popover.Portal container={container}>
      <Popover.Positioner {...overlayAnchor} anchor={props.anchor}>
        <Popover.Popup
          aria-label={label}
          aria-labelledby={labelledBy}
          className={surfaceClass(props)}
          data-kit=""
          id={id}
          initialFocus={initialFocus}
          finalFocus={finalFocus}
          render={(attrs, state) => <div {...attrs} aria-hidden={exitHidden(state)} />}
        >
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  );
}

/** `h3.k-pop-title`, which also names the popover for assistive tech. `id` keeps the board's id (e.g. for `aria-labelledby` from outside). */
export function KitPopoverTitle({ children, id }: Readonly<{ children: ReactNode; id?: string }>) {
  return (
    <Popover.Title className="k-pop-title" id={id} render={<h3 />}>
      {children}
    </Popover.Title>
  );
}

/** The board's round close (`.k-x`), for a popover head (`.k-head`). */
export function KitPopoverClose({ label = "Close" }: Readonly<{ label?: string }>) {
  return (
    <Popover.Close aria-label={label} className="k-x">
      <CloseIcon size={18} />
    </Popover.Close>
  );
}

/**
 * A menu (Account, the rail's More): arrow keys, typeahead, Escape. Non-modal
 * by default, like the board, which leaves the page scrollable behind it.
 */
export function KitMenu({ modal = false, ...props }: ComponentProps<typeof Menu.Root>) {
  return <Menu.Root modal={modal} {...props} />;
}

/** Renders a `<button>`; pass `className` (e.g. `am-b press`) or `render` for the board's trigger. */
export const KitMenuTrigger = Menu.Trigger;

/** The `.k-pop` surface as a `role="menu"` popup; same placement and variants as {@link KitPopoverPopup}. */
export function KitMenuPopup(props: SurfaceProps & Pick<HTMLAttributes<HTMLDivElement>, "aria-describedby"> & Pick<Menu.Popup.Props, "onKeyDown">) {
  const container = usePortalContainer();
  const { children, id, "aria-label": label, "aria-labelledby": labelledBy } = props;
  return (
    <Menu.Portal container={container}>
      <Menu.Positioner {...overlayAnchor}>
        <Menu.Popup
          onKeyDown={props.onKeyDown}
          onKeyDownCapture={pressMenuOnce}
          aria-describedby={props["aria-describedby"]}
          aria-label={label}
          aria-labelledby={labelledBy}
          className={clsx(surfaceClass(props), styles.menu)}
          data-kit=""
          id={id}
          render={(attrs, state) => <div {...attrs} aria-hidden={exitHidden(state)} />}
        >
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

type RowProps = Readonly<{
  /** The row's leading glyph (18 px, from `Icons.tsx`). */
  icon?: ReactNode;
  /** A trailing glyph (`.mm-end`, 14 px), e.g. an external-link arrow. */
  end?: ReactNode;
  /** Extra board classes (e.g. `am-out`). */
  className?: string;
  children: ReactNode;
}>;

function RowContent({ icon, end, children }: RowProps) {
  return (
    <>
      {icon}
      {children}
      {end === undefined ? null : <span className="mm-end">{end}</span>}
    </>
  );
}

/** A menu row that acts (`button.mm-i`, e.g. Log out). Closes the menu on click. */
export function KitMenuItem({ onClick, disabled, "aria-keyshortcuts": shortcut, "aria-label": label, "aria-haspopup": popup, ...row }: RowProps & Readonly<{ onClick?: () => void; disabled?: boolean; "aria-keyshortcuts"?: string; "aria-label"?: string; "aria-haspopup"?: "dialog" | "menu" }>) {
  return (
    <Menu.Item aria-keyshortcuts={shortcut} aria-label={label} aria-haspopup={popup} className={clsx("mm-i", row.className)} disabled={disabled} nativeButton onClick={onClick} render={<button type="button" />}>
      <RowContent {...row} />
    </Menu.Item>
  );
}

/** Rows of which one is chosen (`KitMenuRadioItem`), under their own heading (`label`) or named by the menu around them. */
export function KitMenuRadioGroup<Value extends string>({ label, value, onValueChange, children }: Readonly<{ label?: string; value: Value; onValueChange: (value: Value) => void; children: ReactNode }>) {
  const id = useId();
  return <Menu.RadioGroup aria-labelledby={label ? id : undefined} value={value} onValueChange={onValueChange}>
    {label ? <span className={clsx("k-flabel", styles.menuLabel)} id={id}>{label}</span> : null}
    {children}
  </Menu.RadioGroup>;
}

/** One of a group's rows: a check at its end while it is the chosen one. Closes the menu on click. */
export function KitMenuRadioItem({ value, icon, children }: Readonly<{ value: string; icon?: ReactNode; children: ReactNode }>) {
  return (
    <Menu.RadioItem className="mm-i" closeOnClick nativeButton render={<button type="button" />} value={value}>
      <RowContent end={<Menu.RadioItemIndicator><CheckIcon size={14} /></Menu.RadioItemIndicator>} icon={icon}>{children}</RowContent>
    </Menu.RadioItem>
  );
}

/**
 * A menu row that navigates (`a.mm-i`), through Next's router. Closes the menu on click, as the
 * board does. `target="_blank"` opens another site in a new tab (with `rel="noopener noreferrer"`);
 * say so in `aria-label` ("Docs, opens in a new tab").
 */
export function KitMenuLinkItem({ href, prefetch, target, onNavigate, "aria-label": label, ...row }: RowProps & Readonly<{ href: string; prefetch?: boolean; target?: "_blank"; onNavigate?: ComponentProps<typeof Link>["onNavigate"]; "aria-label"?: string }>) {
  const content = <RowContent {...row} />;
  const link = target === "_blank"
    ? <a href={href} rel="noopener noreferrer" target="_blank">{content}</a>
    : <Link href={href} onNavigate={onNavigate} prefetch={prefetch}>{content}</Link>;
  return <Menu.LinkItem aria-label={label} className={clsx("mm-i", row.className)} closeOnClick render={link} />;
}

/** `.mm-sep`: the hairline between a menu's groups. */
export function KitMenuSeparator() {
  return <Menu.Separator className="mm-sep" />;
}
