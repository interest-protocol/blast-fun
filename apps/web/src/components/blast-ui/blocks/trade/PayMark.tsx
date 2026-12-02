import { CoinMark } from "../../CoinMark";
import { SuiDropIcon } from "../../Icons";
import styles from "./PayMark.module.css";

/** The pay coin beside an amount: SUI's bare drop, USDC's round logo; 14 or 16 px tall. */
export function PayMark({ pay, size }: Readonly<{ pay: "sui" | "usdc"; size: 14 | 16 }>) {
  return pay === "sui"
    ? <SuiDropIcon className={size === 16 ? styles.drop : styles.dropSm} />
    : <CoinMark coin={{ key: pay, iconUrl: null }} size={size} />;
}
