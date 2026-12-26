import type { ReactNode } from "react";
import { AlertCircleIcon } from "../../Icons.tsx";
import styles from "./PermanentNotice.module.css";

/**
 * A choice that can never be undone after creation (who receives the coins, a schedule nobody can
 * stop). It reads before anything else in its section: the caution colour, an icon and a title in
 * the card title's size, then one short sentence on what it means for the person.
 */
export function PermanentNotice({ id, title, children }: Readonly<{ id?: string; title: string; children: ReactNode }>) {
  return (
    <div className={styles.notice} id={id} role="note">
      <AlertCircleIcon strokeWidth={2.2} className={styles.icon} />
      <div>
        <strong><span className="sr-only">Caution: </span>{title}</strong>
        <p className={styles.body}>{children}</p>
      </div>
    </div>
  );
}
