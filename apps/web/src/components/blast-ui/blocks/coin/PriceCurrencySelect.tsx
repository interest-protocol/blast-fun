"use client";

import { useCoinPriceCurrency } from "./price-currency.ts";
import { SelectField } from "../../kit/FormFields.tsx";

/** The market cap stays in USD. Only the unit price and price chart change. */
export function PriceCurrencySelect() {
  const display = useCoinPriceCurrency();
  if (!display?.quoteType) return null;
  return <SelectField aria-label="Price currency" data-price-currency="" size="md" variant="toolbar"
    value={display.currency} onChange={event => display.setCurrency(event.currentTarget.value === "quote" ? "quote" : "usd")}>
    <option value="usd" disabled={display.rate === null && !display.reading}>USD</option>
    <option value="quote">{display.quoteSymbol}</option>
  </SelectField>;
}
