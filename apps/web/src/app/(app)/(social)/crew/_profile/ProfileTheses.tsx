"use client";

import { lazy, Suspense } from "react";
import { SkeletonRows } from "#web/components/blast-ui/kit/KitSkeleton.tsx";

const AuthorTheses = lazy(() => import("#web/components/social/theses/AuthorTheses.tsx"));

/** What an account wrote about its coins and how that did; null while the account is not known. */
export function ProfileTheses({ callsign }: Readonly<{ callsign: string | null }>) {
  const pending = <SkeletonRows count={3} label="Loading theses" />;
  return callsign === null ? pending : <Suspense fallback={pending}><AuthorTheses callsign={callsign} key={callsign} /></Suspense>;
}
