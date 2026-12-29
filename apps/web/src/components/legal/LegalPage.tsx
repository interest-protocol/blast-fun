import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import Link from "next/link";
import { DisclosureSummary } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { DateStamp } from "#web/components/blast-ui/DateStamp.tsx";
import type { ReactNode } from "react";

import styles from "./LegalPage.module.css";

export type LegalSectionLink = {
  id: string;
  label: string;
};

type LegalPageProps = {
  current: "privacy" | "terms";
  title: string;
  description: string;
  effectiveDate: string;
  sections: LegalSectionLink[];
  notice?: ReactNode;
  children: ReactNode;
};

export function LegalPage({
  current,
  title,
  description,
  effectiveDate,
  sections,
  notice,
  children,
}: LegalPageProps) {
  return (
    <>
      <a className={styles.skipLink} href="#legal-document">Skip to document</a>
      <main className={styles.layout} id="legal-document" tabIndex={-1}>
        <PageHeader
          title={title}
          sub={<>Updated <DateStamp at={effectiveDate} plain /></>}
          actions={<nav className={styles.nav} aria-label="Legal documents" data-layout-inset="">
            <Link href="/terms" aria-current={current === "terms" ? "page" : undefined}>Terms</Link>
            <Link href="/privacy" aria-current={current === "privacy" ? "page" : undefined}>Privacy</Link>
          </nav>}
        />
        <p className={styles.lede}>{description}</p>
        <div className={styles.columns}>
          <aside className={styles.toc} aria-label="Document index">
            <details>
              <DisclosureSummary className={styles.tocToggle}>Contents</DisclosureSummary>
              <ol>
                {sections.map(({ id, label }) => <li key={id}><a href={`#${id}`}>{label}</a></li>)}
              </ol>
            </details>
          </aside>
          <article className={styles.document} aria-label={title}>
            {notice && <div className={styles.notice} role="note">{notice}</div>}
            {children}
          </article>
        </div>
      </main>
      <footer className={styles.footer}>
        <a href="mailto:hello@blast.fun">Contact us</a>
        <Link href="/software-notices.txt" prefetch={false}>Software notices</Link>
      </footer>
    </>
  );
}
