"use client";

import dynamic from "next/dynamic";

import { ErrorFallback, type ErrorFallbackProps } from "#web/components/ErrorFallback.tsx";

// Every page of the site carries this file, so the frame loads only once something failed. Without it, the
// global error page takes over.
const PublicPage = dynamic(() => import("#web/components/PublicPage.tsx").then(module => module.PublicPage), { loading: () => null });

/** A failure outside the app shell, or in the shell itself. */
export default function RootError(props: ErrorFallbackProps) {
  return <PublicPage nonce={null}><main><ErrorFallback {...props} /></main></PublicPage>;
}
