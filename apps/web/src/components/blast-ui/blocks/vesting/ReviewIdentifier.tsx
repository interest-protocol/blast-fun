import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import styles from "#web/components/blast-ui/blocks/vesting/CreationReview.module.css";

/** A review row: one press copies the full value. Only a coin type's package is cut; its struct name tells coins apart. */
export function ReviewIdentifier({ label, value, coinType = false }: Readonly<{
  label: string;
  value: string;
  coinType?: boolean;
}>) {
  // Coins get locked for this wallet, so its address is never shortened.
  const shown = coinType ? value.replace(/^([^:]{10})[^:]+(?=::)/, "$1…") : value;
  const role = label === "Who can cancel" ? "cancellation authority" : label.toLowerCase().replace(" wallet", "");
  return (
    <div className={styles.identifier}>
      <span className={styles.identifierLabel}>{label}</span>
      <CopyValue label={coinType ? "coin type" : `${role} address`} value={value}><code>{shown}</code></CopyValue>
    </div>
  );
}
