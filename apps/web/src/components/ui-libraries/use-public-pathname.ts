"use client";

import { usePathname } from "next/navigation";

import { sharedPagePublicPath } from "#web/lib/web-security/shared-page-path.ts";

/**
 * The address the visitor is on. A stored page copy is prerendered at its twin
 * path (`/shared-page/…`) while the browser hydrates at the public path, so a
 * component reading the twin path would render a different shell on the server
 * and the client. Use this instead of `usePathname` everywhere.
 */
export function usePublicPathname(): string {
  const pathname = usePathname();
  return sharedPagePublicPath(pathname) ?? pathname;
}
