"use client";

import "./globals.css";
import "#web/components/blast-ui/blast-ui.css";
import "#web/components/blast-ui/kit/kit.css";
import { defaultTheme } from "#web/components/blast-ui/default-theme.ts";
import { ErrorFallback, type ErrorFallbackProps } from "#web/components/ErrorFallback.tsx";

/** The root layout itself failed: the default theme and nothing that could fail again. */
export default function GlobalError(props: ErrorFallbackProps) {
  return (
    <html lang="en">
      <body>
        <main data-blast-ui="" {...defaultTheme}><ErrorFallback {...props} /></main>
      </body>
    </html>
  );
}
