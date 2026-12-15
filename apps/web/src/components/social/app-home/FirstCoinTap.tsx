"use client";

import { usePathname, useRouter } from "next/navigation";
import { useLayoutEffect, useState } from "react";

import { OpeningPage, type CoinPreview } from "#web/components/blast-ui/RouteFeedback.tsx";
import { rememberListOrigin } from "#web/components/blast-ui/list-restoration.ts";
import { isHomePath } from "#web/components/blast-ui/nav.ts";
import { warmCoinChart } from "#web/components/charts/kline/coin-renderer.ts";
import { connectFirstTap } from "#web/lib/first-tap.ts";

// Keep early feedback independent of the still-hydrating board and its providers.
export function FirstCoinTap() {
  const router = useRouter();
  const pathname = usePathname();
  const [opening, setOpening] = useState<{ symbol: string; coin: CoinPreview } | null>(null);
  useLayoutEffect(() => connectFirstTap((href, symbol, coin, signal) => {
    signal.addEventListener("abort", () => setOpening(null), { once: true });
    setOpening({ symbol, coin });
    warmCoinChart();
    rememberListOrigin(href);
    router.push(href);
  }), [router]);
  return opening && isHomePath(pathname) ? <OpeningPage {...opening} /> : null;
}
