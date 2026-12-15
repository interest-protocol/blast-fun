import { PageBack } from "#web/components/blast-ui/PageBack.tsx";
import styles from "#web/components/blast-ui/blocks/profile/Profile.module.css";

/** Connections always belong to the viewed profile, even when opened from a shared URL. */
export function BackBar({ href, label, pageHead = true }: Readonly<{
  href: string; label: string; pageHead?: boolean;
}>) {
  return (
    <div className={pageHead ? styles.backbar : `${styles.backbar} ${styles.overTitle}`} data-back-bar="" data-page-head={pageHead ? "" : undefined}>
      <PageBack parent={{ href, label }} fixedParent={label.startsWith("@")} />
    </div>
  );
}
