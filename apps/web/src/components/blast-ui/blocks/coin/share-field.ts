import { CARD_DEFS, FIELD, LOCKUP } from "../profile/pnl-art.ts";

/** The coin cards' background: Blast's helmet field and lockup, as one image. */
export const SHARE_FIELD = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675"><defs>${CARD_DEFS}</defs>${FIELD}${LOCKUP}</svg>`,
);
