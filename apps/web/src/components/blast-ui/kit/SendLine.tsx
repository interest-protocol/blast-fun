import clsx from "clsx";

import type { SendLineText } from "./send-line.ts";
import styles from "./SendLine.module.css";

/**
 * The last thing a trader reads before their own coins leave, right above the button. A phone's field cuts an
 * address and a name hides it, so the whole one stands here.
 */
export function SendLine({ id, line }: Readonly<{ id?: string; line: SendLineText }>) {
  return (
    <p aria-live="polite" className={clsx("ws-line", styles.line)} data-err={line.err ? "true" : "false"} id={id}>
      {line.text}
      {line.address === null ? null : <><span className={styles.address}>{line.address}</span>Transfers can’t be reversed.</>}
    </p>
  );
}
