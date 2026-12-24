"use client";

import { lazy, Suspense } from "react";
import { PendingPanel } from "#web/components/blast-ui/PendingPanel.tsx";

const AuthorTheses = lazy(() => import("#web/components/social/theses/AuthorTheses.tsx"));

/** What an account wrote about its coins and how that did; null while the account is not known. */
export function ProfileTheses({ callsign }: Readonly<{ callsign: string | null }>) {
  const pending = <PendingPanel label="Loading theses" />;
  return callsign === null ? pending : <Suspense fallback={pending}><AuthorTheses callsign={callsign} key={callsign} /></Suspense>;
}
