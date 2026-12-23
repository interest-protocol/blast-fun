import type { ReactNode } from "react";

/**
 * A page drawn as its own loading screen. React mounts the page anew when it arrives, so anything
 * typed, opened or saved in this copy would be lost with it: it takes no input, and the shell
 * restores the scroll position only in the page. It keeps a box, because the router scrolls to it.
 */
export function PendingPage({ children }: Readonly<{ children: ReactNode }>) {
  return <div data-restoration-pending="true" inert>{children}</div>;
}
