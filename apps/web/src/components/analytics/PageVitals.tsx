"use client";

import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { useEffect } from "react";

import { commitPageView } from "#web/lib/live-stream/page-timing-browser.ts";

export function PageVitals() {
  const pathname = usePublicPathname();
  useEffect(() => { commitPageView(pathname); }, [pathname]);
  return null;
}
