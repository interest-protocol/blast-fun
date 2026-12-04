import { referralPageMetadata } from "#web/lib/backend-api/referrals.ts";
import type { ReferralSearchParams } from "#web/modules/social/referrals/share.ts";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { cache } from "react";

import { AppHomeScreen } from "#web/components/social/app-home/AppHomeScreen.tsx";
import { APP_HOME_PREFS_COOKIE, LAUNCHES_WINDOW, parseAppHomePrefs } from "#web/components/social/app-home/app-home-model.ts";
import { recordMetric } from "@blast/core/lib/metrics.ts";
import { requestLaunchFlags } from "#web/lib/launch-flags.server.ts";
import { readAppHomeFromBackend } from "#web/lib/backend-api/social-reads.ts";

// Home's title is the brand alone (FEATURE-MAP §0.3). `/` serves this page, so `/` is its address.
export async function generateMetadata({ searchParams }: Readonly<{ searchParams: ReferralSearchParams }>): Promise<Metadata> {
  return { ...await referralPageMetadata(searchParams) ?? { title: { absolute: "Blast" } }, alternates: { canonical: "/" } };
}

const requestNow = cache((): number => Date.now());

/**
 * `/` while the social feed is on (an internal rewrite): the app Home. The
 * device's `blast.appHome.v2` cookie picks the tab, lane, layout, filters and
 * quick-buy amount, so the server paints the first frame as the reader left
 * it; the columns are read on the server exactly as `GET /api/app/home`
 * answers the browser. A failed read paints the columns' retry state.
 */
export default async function SocialHomePage() {
  await connection();
  const { trading } = await requestLaunchFlags();
  const prefs = parseAppHomePrefs((await cookies()).get(APP_HOME_PREFS_COOKIE)?.value);
  // Home reopened on any tab but Launches skips the board read; the browser reads it if the reader goes back.
  const initial = prefs.tab !== "launches" ? null : await readAppHomeFromBackend(LAUNCHES_WINDOW).catch(() => {
    recordMetric("social.home", { outcome: "error", read: "app-home" });
    return null;
  });
  return <AppHomeScreen initial={initial} initialPrefs={prefs} nowMs={requestNow()} trading={trading} />;
}
