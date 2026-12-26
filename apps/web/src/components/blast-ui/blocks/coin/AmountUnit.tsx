import { CoinArtwork } from "../../CoinArtwork.tsx";
import { coinBrand } from "../../coin-brand.ts";
import { SuiDropIcon } from "../../Icons.tsx";
import styles from "./AmountUnit.module.css";

/** Which coin an amount is in. */
export type AmountUnitCoin = Readonly<{ id: string; symbol: string; iconUrl?: string | null; coinType?: string }>;

/**
 * The coin after an amount as its 16px logo: the coin's own icon, a known quote's brand, else the
 * same generated mark its row shows. Every mark is one width, so amounts line up on their right
 * edge whatever the ticker; the ticker stays for assistive technology.
 * `onAccent`: on a main button, where Sui's drop takes the colour of the words: its blue fades on a pink or blue fill.
 */
export function AmountUnit({ unit, onAccent = false }: Readonly<{ unit: AmountUnitCoin; onAccent?: boolean }>) {
  const drop = onAccent && coinBrand(unit.coinType ?? unit.id)?.shape === "glyph";
  return (
    <span className={styles.unit}>
      {drop ? <SuiDropIcon className={styles.drop} /> : <CoinArtwork coinType={unit.coinType} fallbackId={unit.id} symbol={unit.symbol} src={unit.iconUrl ?? null} size={16} />}
      <span className="sr-only"> {unit.symbol}</span>
    </span>
  );
}
