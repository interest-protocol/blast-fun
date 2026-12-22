"use client";

import type { ComponentProps } from "react";

import { isTestQuoteType } from "#web/lib/test-launches.ts";
import { useWatchStar } from "#web/components/social/watchlist/Watchlist.tsx";

import { SalePage } from "./SalePage";

/**
 * The sale page with the watchlist's star wired in (UI-12, OA-11, §10.2). The server renders it off,
 * the same for every reader; the viewer's stars arrive after hydration.
 */
export function WatchedSalePage(props: Omit<ComponentProps<typeof SalePage>, "watch">) {
  const presale = props.detail.presale;
  const star = useWatchStar(presale, isTestQuoteType(presale.quote_type));
  return <SalePage {...props} watch={star} />;
}
