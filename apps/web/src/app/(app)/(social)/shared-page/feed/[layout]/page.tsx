import type { Metadata } from "next";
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
export const dynamicParams = false;

export const metadata: Metadata = { title: { absolute: "Blast" }, alternates: { canonical: "/" } };

export function generateStaticParams() {
  return SHARED_PAGE_LAYOUTS.map((layout) => ({ layout }));
}

/** When this copy was built. One value for the whole render. */
const buildTime = cache((): number => Date.now());

export default async function SharedHomePage({ params }: Readonly<{ params: Promise<{ layout: string }> }>) {
  const nowMs = buildTime();
  const [{ layout }, { trading }, initial] = await Promise.all([params, requestLaunchFlags(), readSharedAppHome()]);
  // A failed read on a rebuild keeps the last good copy instead of storing an
  // empty board for every visitor. The build (and `next dev`) still renders
  // one, so a backend outage never fails a deploy; the next rebuild replaces it.
  if (initial === null && !webConfig().building && !webConfig().development) {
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
