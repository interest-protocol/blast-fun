"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { commitPageView } from "#web/lib/live-stream/page-timing-browser.ts";

export function PageVitals() {
  const pathname = usePathname();
  useEffect(() => { commitPageView(pathname); }, [pathname]);
  return null;
}
