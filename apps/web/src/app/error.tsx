"use client";

import { ErrorFallback, type ErrorFallbackProps } from "#web/components/ErrorFallback.tsx";
import { PublicPage } from "#web/components/PublicPage.tsx";

/** A failure outside the app shell, or in the shell itself. */
export default function RootError(props: ErrorFallbackProps) {
  return <PublicPage nonce={null}><main><ErrorFallback {...props} /></main></PublicPage>;
}
