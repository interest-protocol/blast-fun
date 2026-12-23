import type { ReactNode } from "react";

import styles from "./PendingPage.module.css";

/**
 * A page drawn as its own loading screen. React mounts the page anew when it arrives, so anything
 * typed, opened or saved in this copy would be lost with it: it takes no input.
 */
export function PendingPage({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={styles.page} inert>{children}</div>;
}
