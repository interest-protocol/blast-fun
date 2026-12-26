import type { ReactNode } from "react";

import styles from "../../../kit/window-dock.module.css";

/** The swap window's button stays in reach while the form scrolls behind it. */
export const swapDock = (end: ReactNode) => <div className={styles.dock} data-sheet-dock="">{end}</div>;
