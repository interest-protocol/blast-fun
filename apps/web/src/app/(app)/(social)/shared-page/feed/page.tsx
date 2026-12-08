import type { Metadata } from "next";

import { SharedCopyMark } from "#web/components/shared-copy/SharedCopy.tsx";
import { CoinHome } from "#web/components/social/coin-home/CoinHome.tsx";
import { readSharedHome } from "#web/lib/backend-api/shared-home.ts";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { webConfig } from "#web/lib/server-config.ts";

/**
 * The shared copy of Home, `/` and `/feed` (see the header of
 * apps/web/src/lib/web-security/page-cache.ts). The
 * proxy sends an anonymous visit here only while `BLAST_PAGE_CACHE` lists
 * `home`, and answers 404 to anyone else asking for this address. Built with
 * no request: it must read no viewer data, cookie or request header. It shows
 * what a visitor with no Home cookie and no query gets from the strict page.
 */
export const dynamic = "force-static";
export const revalidate = 10;

export const metadata: Metadata = { title: { absolute: "Blast" }, alternates: { canonical: "/" } };

export default async function SharedHomePage() {
  const [{ trading }, home] = await Promise.all([requestLaunchFlags(), readSharedHome()]);
  // A failed read on a rebuild keeps the last good copy instead of storing an
  // empty section for every visitor. The build (and `next dev`) still renders
  // one, so a backend outage never fails a deploy; the next rebuild replaces it.
  if (home.failed.length > 0 && !webConfig().building && !webConfig().development) {
    throw new Error(`The shared Home copy kept its last good version: ${home.failed.join(", ")} failed.`);
  }
  return (
    <>
      <SharedCopyMark builtAt={home.nowMs} />
      <CoinHome
        initial={home.coins}
        initialRows={home.rows}
        initialState={home.state}
        nowMs={home.nowMs}
        sections={home.sections}
        traders={home.traders}
        posts={home.posts}
        trading={trading}
      />
    </>
  );
}
