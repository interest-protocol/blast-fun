import { DiagnosticText } from "../../DiagnosticText.tsx";
import { Notice } from "../../kit/Notice.tsx";
import { SkeletonLine } from "../../Skeleton.tsx";
import styles from "./purchase-form.module.css";

export type PurchaseStatusLine = Readonly<{ tone: "ink" | "warn" | "down" | "up"; text: string; /** Still being checked: a skeleton, and `text` is spoken. */ pending?: boolean }>;

function StatusText({ status }: Readonly<{ status: PurchaseStatusLine }>) {
  if (status.pending) return <SkeletonLine label={status.text} status={false} />;
  return status.tone === "down" ? <DiagnosticText message={status.text} /> : status.text;
}

/**
 * The one line under what is being bought (`CoinNameForm`, `BoostForm`), its
 * height held for two lines. With `input`, a to-do (amber) is a label for that
 * field, so pressing it puts the cursor back there. The live region stays while
 * its words change, so each change is spoken.
 */
export function PurchaseStatus({ id, input, status }: Readonly<{ id?: string; input?: string; status: PurchaseStatusLine | null }>) {
  const text = status && <StatusText status={status} />;
  return <div id={id} role="status" className={styles.status} data-tone={status?.tone}>
    {!status || status.tone === "ink" ? text : <Notice tone={status.tone} htmlFor={status.tone === "warn" ? input : undefined}>{text}</Notice>}
  </div>;
}
