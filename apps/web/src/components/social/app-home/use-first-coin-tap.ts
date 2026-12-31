"use client";

import { useRouter } from "next/navigation";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { useLayoutEffect } from "react";

import { rememberListOrigin } from "#web/components/blast-ui/list-restoration.ts";
import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";
import { isHomePath } from "#web/components/blast-ui/nav.ts";
import { readPressedCoin } from "#web/components/social/bonding/pressed-coin-read.ts";
import { connectFirstTap, finishFirstNavigation } from "#web/lib/first-tap.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

export function useFirstCoinTap() {
  const router = useRouter();
  const pathname = usePublicPathname();
  const client = useAppQueryClient();
  useLayoutEffect(() => {
    // Unmount the independent preview after this commit, before the next paint.
    if (!isHomePath(pathname)) queueMicrotask(finishFirstNavigation);
  }, [pathname]);
  useLayoutEffect(() => connectFirstTap(href => {
    warmCoinChart();
    rememberListOrigin(href);
    readPressedCoin(client, href);
    router.push(href);
  }), [router, client]);
}
