import { AmountUnit, type AmountUnitCoin } from "./AmountUnit.tsx";
import styles from "./CoinPrice.module.css";

/** What something costs: "25" and the coin it is paid in. */
export type CoinPriceValue = Readonly<{ amount: string; unit: AmountUnitCoin }>;

/**
 * A price with its coin's logo in place of the ticker, never split over two lines. Read out as "25 SUI".
 * `onAccent`: on a main button, where the drop takes the button's text colour (`AmountUnit`).
 */
export function CoinPrice({ price, onAccent = false }: Readonly<{ price: CoinPriceValue; onAccent?: boolean }>) {
  return <span className={styles.price}>{price.amount}<AmountUnit unit={price.unit} onAccent={onAccent} /></span>;
}
