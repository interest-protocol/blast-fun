import { Button } from "../../Button";
import { BoltIcon } from "../../Icons";
import { PayMark } from "./PayMark";
import styles from "./QuickBuyButton.module.css";

export type QuickBuyPay = Readonly<{ key: "sui" | "usdc"; symbol: string }>;

/**
 * ⚡ on a coin: one press opens its buy with the trader's saved amount in the pay coin, shown as
 * the amount and the coin's logo. With no amount (a route that cannot spend it) it reads Buy.
 * A desktop shows the bolt; a phone, where the pill stays on every row, shows amount and coin only.
 */
export function QuickBuyButton({ amount, pay, label, onClick }: Readonly<{
  amount: string | null;
  pay: QuickBuyPay | null;
  /** The accessible name: what, how much and in which coin. */
  label: string;
  onClick: () => void;
}>) {
  return <Button aria-haspopup="dialog" aria-label={label} className={styles.button} data-slot="quick-buy" onClick={onClick} size="sm">
    <BoltIcon className={styles.bolt} />
    {amount === null ? <span>Buy</span> : <span className="num">{amount}</span>}
    {amount !== null && pay ? <span className={styles.coin}><PayMark pay={pay.key} size={16} /></span> : null}
  </Button>;
}
