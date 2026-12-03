"use client";

import { Tooltip } from "@base-ui/react/tooltip";
import clsx from "clsx";
import type { ReactElement, ReactNode } from "react";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import styles from "./KitTooltip.module.css";
import { overlayAnchor } from "./overlay-anchor.ts";

/** The board's hover delay on a rail tip (`transition-delay: .3s`). */
const HOVER_DELAY_MS = 300;

type KitTooltipProps = Readonly<{
  /** One word: the board's tips name the place ("Home", "Swap"). */
  label: ReactNode;
  /**
   * The hotkey chip after the label. A string renders as is; pass a node to
   * mirror the board's inner markup (e.g. `<span className="sc-interp">S</span>`).
   */
  hotkey?: ReactNode;
  /** The trigger. It must forward props and a ref to one element (a link or button). */
  children: ReactElement;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
}>;

/**
 * The board's `.k-tip`: a small label to the right of a rail button, shown on
 * hover or keyboard focus. Base UI owns open state, delay and hover intent;
 * the tip is portalled into the Blast UI root and laid over the trigger's box
 * so kit.css's `left: calc(100% + 14px); top: 50%` places it as on the board.
 * `is-on` follows the open state, minus the enter and exit frames, so the
 * board's fade-and-slide runs both ways. kit.css hides tips under 700 px.
 */
export function KitTooltip({ label, hotkey, children, open, defaultOpen, onOpenChange, disabled }: KitTooltipProps) {
  const container = usePortalContainer();
  return (
    <Tooltip.Root
      defaultOpen={defaultOpen}
      disabled={disabled}
      onOpenChange={onOpenChange}
      open={open}
    >
      <Tooltip.Trigger closeDelay={0} delay={HOVER_DELAY_MS} render={children} />
      <Tooltip.Portal container={container}>
        <Tooltip.Positioner {...overlayAnchor}>
          <Tooltip.Popup
            className={(state) =>
              clsx("k-tip", styles.tip, state.open && state.transitionStatus !== "starting" && "is-on")
            }
            data-kit=""
          >
            {label}
            {hotkey === undefined ? null : <span className={clsx("k-key", styles.key)}>{hotkey}</span>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
