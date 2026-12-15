import { splitDiagnostic } from "#web/lib/errors.ts";
import { StatusText } from "#web/components/launchpad/primitives/StatusText.tsx";
import styles from "#web/components/launchpad/trade/trade.module.css";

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
