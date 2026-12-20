import type { ReactNode } from "react";

import styles from "./PageHeader.module.css";

/** Page titles and actions share the same type scale and spacing on every tool. */
export function PageHeader({
  title,
  sub,
  actions,
  titleId,
  timing,
}: Readonly<{ title: ReactNode; sub?: ReactNode; actions?: ReactNode; titleId?: string; timing?: Readonly<{
  "data-timed-page": "coin";
  "data-timing-state": "settled";
}> }>) {
  return (
    <header className={styles.phead} data-page-head="" {...timing}>
      <div>
        <h1 id={titleId}>{title}</h1>
        {sub ? <div className={styles.sub}>{sub}</div> : null}
      </div>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </header>
  );
}
