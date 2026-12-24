"use client";

import { useRef, type ReactNode } from "react";
import { useServerInsertedHTML } from "next/navigation";

import { coinCatalogSlot } from "@blast/core/modules/social/coins/coin-catalog-slot.ts";
import { PAGE_COINS_ID } from "#web/lib/page-coins.ts";

/**
 * Hands the server's coin list to the browser (`page-coins.ts`), in the page's head and once. When a page answers 404 or
 * fails, Next throws away the HTML drawn so far and lets the browser draw the page; what is inserted this way stays. It
 * goes around the page, so the list is in before anything below can fail.
 */
export function PageCoins({ children }: Readonly<{ children: ReactNode }>) {
  const json = coinCatalogSlot.held?.source.replace(/</g, "\\u003c");
  const written = useRef(false);
  useServerInsertedHTML(() => {
    if (!json || written.current) return null;
    written.current = true;
    return <script id={PAGE_COINS_ID} type="application/json" dangerouslySetInnerHTML={{ __html: json }} />;
  });
  return children;
}
