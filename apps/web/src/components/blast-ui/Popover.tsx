"use client";

import { Popover } from "@base-ui/react/popover";
import clsx from "clsx";
import type { ReactNode } from "react";

import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";

export { Popover };

type PopoverSurfaceProps = Readonly<{
  /** Keep nested controls inside a native modal in the browser top layer. */
  portal?: HTMLElement | null;
  positioner?: Omit<Popover.Positioner.Props, "children">;
  popup?: Omit<Popover.Popup.Props, "children"> & Partial<Record<`data-${string}`, string | boolean>>;
  children: ReactNode;
}>;

/** Every popover is the shared thick glass (Jose, 2026-12-08: glass everywhere); the caller's class sets size and spacing. */
export function PopoverSurface({ portal, positioner, popup, children }: PopoverSurfaceProps) {
  const container = usePortalContainer();
  const className = popup?.className;
  return (
    <Popover.Portal container={portal ?? container}>
      <Popover.Positioner {...positioner}>
        <Popover.Popup
          {...popup}
          className={typeof className === "function" ? (state) => clsx("k-glass-thick", className(state)) : clsx("k-glass-thick", className)}
        >
          {children}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  );
}
