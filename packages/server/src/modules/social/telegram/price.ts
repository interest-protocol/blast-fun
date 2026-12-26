import { curvePrice, formatPrice } from "@interest-protocol/blast-sdk/launchpad";
import { SUI_DECIMALS } from "@mysten/sui/utils";
import type { Market } from "./market.ts";

// SDK price is a ratio of atoms. Compare whole-token SUI prices by cross multiplication.
export function spot(market: Market) {
  const ratio = curvePrice(market.launch);
  if (!ratio) throw new RangeError("Empty reserve");
  return {
    numerator: ratio.numerator * 10n ** BigInt(market.decimals),
    denominator: ratio.denominator * 10n ** BigInt(SUI_DECIMALS),
  };
}

export function curvePriceText(market: Market) {
  return formatPrice(spot(market));
}
