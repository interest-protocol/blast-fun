"use client";

import { usePathname, useRouter } from "next/navigation";
import { useLayoutEffect } from "react";

import { rememberListOrigin } from "#web/components/blast-ui/list-restoration.ts";
import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";
import { isHomePath } from "#web/components/blast-ui/nav.ts";
import { connectFirstTap, finishFirstNavigation } from "#web/lib/first-tap.ts";

export function useFirstCoinTap() {
  const router = useRouter();
  const pathname = usePathname();
  useLayoutEffect(() => {
    // Unmount the independent preview after this commit, before the next paint.
    if (!isHomePath(pathname)) queueMicrotask(finishFirstNavigation);
  }, [pathname]);
  useLayoutEffect(() => connectFirstTap(href => {
    warmCoinChart();
    rememberListOrigin(href);
    router.push(href);
  }), [router]);
}
