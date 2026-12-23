import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import { readableUsdPrice } from "#web/lib/market-format.ts";
import { stampAmount, type ThesisPosition } from "./thesis-stamp.ts";

/** The exact position behind the stamp, one tap away; nothing behind a private one. */
export function factsOf(position: ThesisPosition, symbol: string) {
  if (position.kind === "private") return [];
  return [
    ...(position.kind === "none" ? [] : [{ label: "Held", value: `${stampAmount(position)} ${symbol}` }]),
    ...(position.priceUsd === null ? [] : [{ label: "Price", value: readableUsdPrice(position.priceUsd) }]),
    { label: "As of", value: <DateStamp at={position.asOfMs} clock plain /> },
  ];
}
