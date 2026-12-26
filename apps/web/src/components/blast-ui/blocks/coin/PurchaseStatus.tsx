import { DiagnosticText } from "../../DiagnosticText.tsx";
import { AlertCircleIcon, CheckIcon } from "../../Icons.tsx";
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
 * field, so pressing it puts the cursor back there.
 */
export function PurchaseStatus({ id, input, status }: Readonly<{ id?: string; input?: string; status: PurchaseStatusLine | null }>) {
  const icon = status?.tone === "warn" || status?.tone === "down" ? <AlertCircleIcon /> : status?.tone === "up" ? <CheckIcon /> : null;
  const body = status ? <>{icon}<span><StatusText status={status} /></span></> : null;
  if (input && status?.tone === "warn") return <label id={id} htmlFor={input} role="status" className={styles.status} data-tone="warn">{body}</label>;
  return <p id={id} role="status" className={styles.status} data-tone={status?.tone}>{body}</p>;
}
