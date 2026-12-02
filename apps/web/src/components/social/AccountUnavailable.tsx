"use client";

import { Button } from "#web/components/blast-ui/Button.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";

const ACCOUNT_UNAVAILABLE = "Your account is unavailable";

/** Signed in, but the session names no account: Retry reloads the page, which restores it. `listEmpty` as on `EmptyState`. */
export function AccountUnavailable({ listEmpty = false }: Readonly<{ listEmpty?: boolean }>) {
  return <EmptyState action={<Button onClick={() => window.location.reload()} size="sm">Retry</Button>} listEmpty={listEmpty} role="alert" title={ACCOUNT_UNAVAILABLE}>
    <DiagnosticCode generic={ACCOUNT_UNAVAILABLE} message={diagnosticMessage(ACCOUNT_UNAVAILABLE, { code: "account_unavailable" })} />
  </EmptyState>;
}
