"use client";

import { Button, ButtonLink } from "#web/components/blast-ui/Button.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import styles from "./ErrorFallback.module.css";

export type ErrorFallbackProps = Readonly<{ error: Error & { digest?: string }; retry: () => void }>;

/** The one page-level failure, drawn like the 404. The boundary that uses it supplies the page around it. */
export function ErrorFallback({ error, retry }: ErrorFallbackProps) {
  const reference = error.digest && /^[a-zA-Z0-9_-]{1,128}$/.test(error.digest) ? error.digest : null;
  return (
    <EmptyState
      page
      heading={1}
      role="alert"
      title="This page could not load"
      action={<>
        <Button variant="primary" onClick={retry} type="button">Try again</Button>
        <ButtonLink variant="secondary" href="/">Back to Home</ButtonLink>
      </>}
    >
      Your saved drafts are still available.
      <span className={styles.code}>Code: page_unavailable.{reference ? ` Reference: ${reference}.` : ""}</span>
    </EmptyState>
  );
}
