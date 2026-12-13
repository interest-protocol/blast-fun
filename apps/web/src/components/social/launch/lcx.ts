import { scopedCx } from "#web/components/ui-libraries/scoped-cx.ts";

import styles from "./launch.module.css";

/** Class names for `/launch`'s own parts (`lc-*`); Create's shared parts use Create's `cx`. */
export const lcx = scopedCx(styles);

/** Named slots for shared controls in this stylesheet. Resolve with lcx to keep scoped and global selectors together. */
export const launchSlots = {
  block: "lc-block",
  description: "lc-desc",
  loadingLogo: "lc-logo-skel",
  loadingRow: "lc-row-skel",
  logo: "lc-logo",
  quoteMenu: "lc-quote-menu",
  quoteOption: "lc-quote-option",
  reset: "lc-reset",
  sheetCta: "lc-sheet-cta",
  wait: "lc-wait",
} as const;
