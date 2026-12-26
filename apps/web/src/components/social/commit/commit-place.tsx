import clsx from "clsx";
import type { ComponentProps } from "react";

import type { TransactionForm } from "#web/components/blast-ui/kit/TransactionForm.tsx";
import { SheetDock } from "#web/components/blast-ui/Sheet.tsx";

import styles from "./commit.module.css";

type Dock = NonNullable<ComponentProps<typeof TransactionForm>["dock"]>;

/** Where the form stands: the sheet over a post, the coin window, the presale's own page, or a window that scrolls by itself and brings its own dock. Its rows are the same in all of them. */
export type CommitPlace = "sheet" | "window" | "page" | Readonly<{ dock: Dock }>;

/** Its frame. The window scrolls the form behind its button; a sheet does that itself. */
export const panelClass = (place: CommitPlace) => clsx(styles.panel, place === "window" && styles.window, place === "page" && styles.page);

const sheetDock: Dock = (end) => <SheetDock>{end}</SheetDock>;
const windowDock: Dock = (end) => <div className={styles.windowDock} data-sheet-dock="">{end}</div>;
const pageDock: Dock = (end) => <div className={styles.pageDock}>{end}</div>;

/** Where the button stands: in reach on the bottom edge of what scrolls. On a page it ends the form, and on a short screen it stays above the bottom bar. */
export function commitDock(place: CommitPlace): Dock {
  if (typeof place === "object") return place.dock;
  if (place === "sheet") return sheetDock;
  if (place === "window") return windowDock;
  return pageDock;
}
