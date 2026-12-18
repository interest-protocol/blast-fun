import { CoinArtwork } from "../../CoinArtwork.tsx";
import styles from "./AmountUnit.module.css";

/** Which coin an amount is in. */
export type AmountUnitCoin = Readonly<{ id: string; symbol: string; iconUrl?: string | null; coinType?: string }>;

/**
 * The coin after an amount as its 16px logo: the coin's own icon, a known quote's brand, else the
 * same generated mark its row shows. Every mark is one width, so amounts line up on their right
 * edge whatever the ticker; the ticker stays for assistive technology.
 */
export function AmountUnit({ unit }: Readonly<{ unit: AmountUnitCoin }>) {
  return (
    <span className={styles.unit}>
      <CoinArtwork coinType={unit.coinType} fallbackId={unit.id} src={unit.iconUrl ?? null} size={16} />
      <span className="sr-only"> {unit.symbol}</span>
    </span>
  );
}
