import type { ComponentProps } from "react";
import { CoinPromotion } from "./CoinPromotion.tsx";

// Resume with the checklist in docs/social/promoted-coins.md.
const SHOW_PROMOTE = false;

export function coinPromotionSlot(props: ComponentProps<typeof CoinPromotion>) {
  return SHOW_PROMOTE ? <CoinPromotion {...props} /> : null;
}
