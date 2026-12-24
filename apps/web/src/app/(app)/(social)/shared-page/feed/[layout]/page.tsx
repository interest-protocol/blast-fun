import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";

import { SharedCopyMark } from "#web/components/shared-copy/SharedCopy.tsx";
import { AppHomeScreen } from "#web/components/social/app-home/AppHomeScreen.tsx";
import { APP_HOME_DEFAULT_PREFS } from "#web/components/social/app-home/app-home-model.ts";
import { HeldHomeFigures } from "#web/components/social/app-home/HeldHomeFigures.tsx";
import { readSharedAppHome } from "#web/lib/backend-api/shared-home.ts";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { SHARED_PAGE_LAYOUTS } from "#web/lib/web-security/shared-page-path.ts";

/**
 * The shared copies of Home, `/` and `/feed` (docs/security/page-cache.md):
 * one with the phone's layout alone, one with both. The proxy sends an
 * anonymous visit here only while `BLAST_PAGE_CACHE` lists `home`, and answers
 * 404 to anyone else asking for this address. Built with no request: it must
 * read no viewer data, cookie or request header. It shows what a visitor with
 * no Home cookie and no query gets from the strict page.
 */
export const dynamic = "force-static";
export const revalidate = 30;

export const metadata: Metadata = { title: { absolute: "Blast" }, alternates: { canonical: "/" } };

/** None ahead of time: a build has no coin list. The first visitor after a deploy waits for the copy, as on the strict page. */
export function generateStaticParams() {
  return [];
}

/** When this copy was built. One value for the whole render. */
const buildTime = cache((): number => Date.now());

export default async function SharedHomePage({ params }: Readonly<{ params: Promise<{ layout: string }> }>) {
  const nowMs = buildTime();
  const [{ layout }, { trading }, initial] = await Promise.all([params, requestLaunchFlags(), readSharedAppHome()]);
  if (!SHARED_PAGE_LAYOUTS.some((each) => each === layout)) notFound();
  // A failed read on a rebuild keeps the last good copy instead of storing an
  // empty board for every visitor.
  if (initial === null && !webConfig().development) {
    throw new Error("The shared Home copy kept its last good version: the Launches read failed.");
  }
  return (
    <>
      <SharedCopyMark builtAt={nowMs} />
      <AppHomeScreen
        initial={initial}
        initialPrefs={APP_HOME_DEFAULT_PREFS}
        nowMs={nowMs}
        phoneOnly={layout === "phone"}
        publicLaunches
        seeds={null}
        trading={trading}
      />
      <HeldHomeFigures builtAt={nowMs} />
    </>
  );
}
