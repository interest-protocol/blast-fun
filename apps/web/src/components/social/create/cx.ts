import { scopedCx } from "#web/components/ui-libraries/scoped-cx.ts";

import styles from "./create.module.css";

/**
 * Class names for the Create page: each name the module defines becomes its
 * scoped class plus the plain name (so the shared global rules such as
 * `.card`, `.btn`, `.seg` still apply); any other name passes through.
 * Falsy parts drop. Joined by clsx (OA-28 M6).
 */
export const cx = scopedCx(styles);

/** Named slots for shared controls in this stylesheet. Resolve with cx to keep scoped and global selectors together. */
export const createSlots = {
  action: "cr-cta",
  address: "addr",
  asideCta: "cr-aside-cta",
  buyerSchedule: "cr-buyer-schedule",
  close: "cr-x",
  csvSheet: "cr-csv-sheet",
  description: "cr-desc",
  disclosure: "cr-disclosure",
  foldRow: "cr-disclosure cr-fold-row",
  info: "cr-info",
  input: "cr-in",
  invalid: "bad",
  launchAction: "cr-cta cr-launch-cta",
  listSheet: "cr-list-sheet",
  loadingCard: "card cr-card cr-g",
  logo: "cr-logo",
  previewToggle: "cr-preview-toggle",
  publishBtn: "cr-publish-btn",
  quote: "cr-quote",
  quoteRow: "qp-row",
  quoteSearch: "qp-search",
  quoteSheet: "cr-qsheet",
  segment: "cr-seg",
  sheet: "cr-sheet",
  steps: "cr-steps",
  toggle: "switch",
  unitSelect: "cr-unit-select",
} as const;
