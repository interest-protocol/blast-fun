"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect } from "react";

import { rememberListOrigin } from "#web/components/blast-ui/list-restoration.ts";
import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";
import { connectFirstTap } from "#web/lib/first-tap.ts";

export function useFirstCoinTap() {
  const router = useRouter();
  useLayoutEffect(() => connectFirstTap(href => {
    warmCoinChart();
    rememberListOrigin(href);
    router.push(href);
  }), [router]);
}
