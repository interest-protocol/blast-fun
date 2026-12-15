import { splitDiagnostic } from "#web/lib/errors.ts";
import { StatusText } from "../primitives/StatusText";
import styles from "./trade.module.css";

// Keep read-only notices independent of the interactive rails and their signers.
export function TradeUnavailableNotice({ reason }: Readonly<{ reason: string }>) {
  const { text, detail } = splitDiagnostic(reason);
  return (
    <div className={styles.rail}>
      <p className={styles.notice} data-trade-unavailable="">
        <StatusText tone="caution">{text}</StatusText>
        {detail !== null ? <span className="err-code">{detail}</span> : null}
      </p>
    </div>
  );
}
