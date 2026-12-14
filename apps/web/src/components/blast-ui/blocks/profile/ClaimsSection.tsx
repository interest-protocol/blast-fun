import details from "#web/components/social/profile/Profile.module.css";
import type { ReactNode } from "react";
import styles from "#web/components/social/portfolio/Claims.module.css";

export function ClaimsSection({ fold, title, count, heading, children }: Readonly<{ fold: boolean; title: string; count?: number; heading?: string; children: ReactNode }>) {
  if (fold) {
    return <details className={details.breakdown}>
      <summary>{title}{count == null ? null : <span className={styles.claimsCount}> · {count}</span>}</summary>
      {children}
    </details>;
  }
  if (!heading) return children;
  return <section aria-labelledby={heading} className={styles.claimsPart}>
    <h3 className={styles.claimsH} id={heading}>{title}</h3>
    {children}
  </section>;
}

export function WaitingAmounts({ queued, manual }: Readonly<{ queued: string | null; manual: string | null }>) {
  if (!queued && !manual) return null;
  return <div className={styles.claimsPart}>
    {queued ? <span>Queued for automatic delivery · <b>{queued}</b></span> : null}
    {manual ? <span>Delivery failed · <b>{manual}</b></span> : null}
    <small>Estimated at current prices across linked wallets</small>
  </div>;
}
