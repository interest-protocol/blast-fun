"use client";

import "./shared-sheets.ts";

import dynamic from "next/dynamic";
import { Suspense } from "react";

import { defaultTheme } from "#web/components/blast-ui/default-theme.ts";
import { ErrorFallback, type ErrorFallbackProps } from "#web/components/ErrorFallback.tsx";
import styles from "#web/components/PublicPage.module.css";

// Every page of the site carries this file, so the frame loads only once something failed. Without it, the
// global error page takes over.
const PublicPage = dynamic(() => import("#web/components/PublicPage.tsx").then(module => module.PublicPage));

/** A failure outside the app shell, or in the shell itself. */
export default function RootError(props: ErrorFallbackProps) {
  const message = <main><ErrorFallback {...props} /></main>;
  // The message does not wait for its frame. An empty bar keeps the header's room, so the frame moves no button.
  const alone = <div data-blast-ui="" {...defaultTheme}><div className={styles.page} data-kit=""><div className={styles.bar} />{message}</div></div>;
  return <Suspense fallback={alone}><PublicPage nonce={null}>{message}</PublicPage></Suspense>;
}
