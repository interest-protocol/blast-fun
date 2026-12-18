"use client";

import { useCoinPriceCurrency } from "./price-currency.ts";
import { SelectField } from "../../kit/FormFields.tsx";

/** The market cap stays in USD. Only the unit price and price chart change. */
/** `size` follows the row it sits in: `sm` on the desktop chart toolbar. */
export function PriceCurrencySelect({ size = "md" }: Readonly<{ size?: "sm" | "md" }> = {}) {
  const display = useCoinPriceCurrency();
  if (!display?.quoteType) return null;
  return <SelectField aria-label="Price currency" data-price-currency="" size={size} variant="toolbar"
    value={display.currency} onChange={event => display.setCurrency(event.currentTarget.value === "quote" ? "quote" : "usd")}>
    <option value="usd" disabled={display.rate === null && !display.reading}>USD</option>
    <option value="quote">{display.quoteSymbol}</option>
  </SelectField>;
}
