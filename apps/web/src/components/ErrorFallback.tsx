"use client";

import { KitButton, KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { isLostCode } from "#web/lib/lost-code.ts";
import { pageCoinsJson } from "#web/lib/page-coins.ts";

export type ErrorFallbackProps = Readonly<{ error: Error & { digest?: string }; retry: () => void }>;

/** The one page-level failure, drawn like the 404. The boundary that uses it supplies the page around it. */
export function ErrorFallback({ error, retry }: ErrorFallbackProps) {
  // A page that came without the coin list, or lost a file on its way, can only get it by loading in full.
  const again = () => (pageCoinsJson() === null || isLostCode(error) ? location.reload() : retry());
  const reference = error.digest && /^[a-zA-Z0-9_-]{1,128}$/.test(error.digest) ? error.digest : null;
  return (
    <EmptyState
      page
      heading={1}
      role="alert"
      title="This page could not load"
      action={<>
        <KitButton variant="primary" onClick={again}>Try again</KitButton>
        <KitButtonLink href="/">Back to Home</KitButtonLink>
      </>}
    >
      Your saved drafts are still available.
      <span className="err-code">Code: page_unavailable.{reference ? ` Reference: ${reference}.` : ""}</span>
    </EmptyState>
  );
}
