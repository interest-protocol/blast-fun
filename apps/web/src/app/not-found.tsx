import "./shared-sheets.ts";

import type { Metadata } from "next";
import { headers } from "next/headers";

import { NotFoundPanel } from "#web/components/blast-ui/NotFoundPanel.tsx";
import { PublicPage } from "#web/components/PublicPage.tsx";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";

// Absolute, as the app's other titles read `<Page> · Blast` (FEATURE-MAP §0.3).
export const metadata: Metadata = { title: { absolute: "Page not found · Blast" } };

/**
 * The 404 for a page outside the app shell. An unknown address goes to `(social)/off-the-board`
 * instead, which keeps the shell. Next sends this file's payload with every page, so it stays small
 * and never opens a wallet session.
 */
export default async function NotFound() {
  const [request, { social }] = await Promise.all([headers(), requestLaunchFlags()]);
  return (
    <PublicPage nonce={request.get("x-nonce")}>
      <main><NotFoundPanel launch={social} /></main>
    </PublicPage>
  );
}
