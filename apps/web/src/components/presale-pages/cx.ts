import { scopedCx } from "#web/components/ui-libraries/scoped-cx.ts";

import styles from "./presales.module.css";

/**
 * Class names for the presale pages: each name the module defines becomes its
 * scoped class plus the plain name (so shared global rules such as `.card`,
 * `.btn`, `.up` still apply); any other name passes through. Falsy parts drop.
 * Joined by clsx (OA-28 M6).
 */
export const cx = scopedCx(styles);

/** Named slots for shared controls in this stylesheet. Resolve with cx to keep scoped and global selectors together. */
export const presaleSlots = {
  accessChecking: "access-checking",
  accessMark: "access-mark",
  accessRetry: "access-retry",
  accessSkeletonHero: "access-skeleton-hero",
  accessSkeletonLabel: "access-skeleton-label",
  accessSkeletonNote: "access-skeleton-note",
  accessSubSkeleton: "access-sub-skeleton",
  btnBlock: "btn-block",
  card: "card",
  discoveryMenu: "discovery-menu",
  discoveryOption: "discovery-option",
  followerRow: "fr-row",
  largeBlock: "btn-lg btn-block",
  largeNotify: "btn btn-primary btn-lg btn-block notify-btn",
  moreBacked: "btn btn-quiet btn-sm bk-more",
  moreFollowers: "fr-more",
  notPhone: "not-phone",
  notify: "btn btn-primary notify-btn",
  on: "on",
  overlay: "ovl",
  primary: "btn btn-primary",
  saleHolderAccount: "sale-holder-account",
  tradingChartLoading: "trading-chart-loading",
  watchlist: "watchlist",
} as const;
