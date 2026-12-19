import { CopyValue } from "#web/components/blast-ui/kit/CopyValue.tsx";
import styles from "#web/components/blast-ui/blocks/vesting/CreationReview.module.css";

/** A review row: the short identifier shows its full value on hover and copies it in one press. */
export function ReviewIdentifier({ label, value, coinType = false }: Readonly<{
  label: string;
  value: string;
  coinType?: boolean;
}>) {
  const short = coinType
    ? value.replace(/^([^:]{10})[^:]+(?=::)/, "$1…")
    : `${value.slice(0, 8)}…${value.slice(-6)}`;
  const role = label === "Who can cancel" ? "cancellation authority" : label.toLowerCase().replace(" wallet", "");
  return (
    <div className={styles.identifier} data-coin-type={coinType ? "" : undefined}>
      <span className={styles.identifierLabel}>{label}</span>
      <CopyValue label={coinType ? "coin type" : `${role} address`} value={value}><code>{short}</code></CopyValue>
    </div>
  );
}
