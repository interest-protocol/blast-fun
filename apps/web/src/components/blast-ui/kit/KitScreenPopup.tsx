"use client";

import { focusModal } from "#web/components/ui-libraries/modal-focus.ts";
import { Dialog } from "@base-ui/react/dialog";
import { useState, type ComponentProps, type ReactNode } from "react";

import { PortalHost, usePortalContainer } from "#web/components/ui-libraries/portal.ts";

import styles from "./KitScreenPopup.module.css";

/**
 * A `KitDialog` that takes the whole window: a view of its own over the page, such as the board. It has no scrim, for
 * nothing of the page is left to dim, and it only fades. The settings, menus and sheets it opens stand in it, so none of
 * them can end up behind it. Toasts stand above it all.
 */
export function KitScreenPopup({ children, ...popup }: Readonly<{ children: ReactNode }> & Pick<ComponentProps<typeof Dialog.Popup>, "aria-label" | "initialFocus" | "ref">) {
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
