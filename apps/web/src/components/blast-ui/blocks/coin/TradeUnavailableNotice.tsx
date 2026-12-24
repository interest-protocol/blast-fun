import { splitDiagnostic } from "#web/lib/errors.ts";
import { AlertCircleIcon } from "../../Icons.tsx";
import styles from "./TradeUnavailableNotice.module.css";

// Keep read-only notices independent of the interactive rails and their signers.
export function TradeUnavailableNotice({ reason }: Readonly<{ reason: string }>) {
  const { text, detail } = splitDiagnostic(reason);
  return (
    <p className={styles.notice} data-trade-unavailable="">
      <span className={styles.caution}>
        <AlertCircleIcon strokeWidth={2.2} className={styles.icon} />
        <span className="sr-only">Caution: </span>{text}
      </span>
      {detail !== null ? <span className="err-code">{detail}</span> : null}
    </p>
  );
}
