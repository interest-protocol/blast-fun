"use client";

import clsx from "clsx";
import { useCoinPriceCurrency } from "./price-currency.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { SelectField } from "../../kit/FormFields.tsx";
import toolbar from "../../kit/Toolbar.module.css";
import styles from "./PriceCurrencySelect.module.css";

/**
 * The market cap stays in USD. Only the unit price and price chart change.
 * `size` follows the row it sits in: `sm` on the chart toolbar. `mark` shows the chosen unit as a mark (a dollar sign or
 * the quote coin's icon) at one fixed width, so a long quote symbol never widens the row or shifts it on a switch; the
 * menu still names each unit in full, and the hover title names the chosen one. The native select lies unseen over the
 * face, so the platform still owns the picker; on a coarse pointer it reaches 4 px past the 36 px face for a 44 px tap.
 */
export function PriceCurrencySelect({ size = "md", mark = false }: Readonly<{ size?: "sm" | "md"; mark?: boolean | "plain" }> = {}) {
  const display = useCoinPriceCurrency();
  if (!display?.quoteType) return null;
  const select = <SelectField aria-label="Price currency" data-price-currency="" size={size} variant="toolbar"
    className={mark ? styles.markSelect : undefined} title={mark ? chosenName(display.currency, display.quoteSymbol) : undefined}
    value={display.currency} onChange={event => display.setCurrency(event.currentTarget.value === "quote" ? "quote" : "usd")}>
    <option value="usd" disabled={display.rate === null && !display.reading}>USD</option>
    <option value="quote">{display.quoteSymbol}</option>
  </SelectField>;
  if (!mark) return select;
  return <span className={clsx(styles.mark, mark === "plain" ? styles.plain : toolbar.action)} data-currency-mark="">
    {select}
    <span className={styles.face} aria-hidden="true">
      {display.currency === "usd" ? <span className={styles.dollar}>$</span>
        : <CoinMark size={18} coin={{ key: "quote", coinType: display.quoteType, iconUrl: null, round: true, symbol: display.quoteSymbol }} />}
    </span>
  </span>;
}

function chosenName(currency: "usd" | "quote", quoteSymbol: string) {
  return currency === "usd" ? "Price in USD" : `Price in ${quoteSymbol}`;
}
