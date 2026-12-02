"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { releaseHeldSeeds, SEED_STALE_BOOT_SCRIPT, setSharedCopy, sharedCopyBuiltAt } from "./shared-copy.ts";

const noSubscription = () => () => undefined;

/**
 * Rendered first by every twin page (`src/app/**\/shared-page/`), with the
 * time the copy was built. In the stored HTML it is an inline script that
 * holds seeded numbers before first paint when the copy is old (a shared copy
 * runs under `'unsafe-inline'`, so it needs no nonce). In the browser it marks
 * the page as a shared copy while mounted, which turns off soft refreshes.
 */
export function SharedCopyMark({ builtAt }: Readonly<{ builtAt: number }>) {
  // True on the server and while hydrating its HTML; React never runs a script a client render adds.
  const fromServer = useSyncExternalStore(noSubscription, () => false, () => true);
  useEffect(() => {
    setSharedCopy(builtAt);
    return () => {
      releaseHeldSeeds();
      setSharedCopy(null);
    };
  }, [builtAt]);
  return fromServer ? <script data-built={builtAt} dangerouslySetInnerHTML={{ __html: SEED_STALE_BOOT_SCRIPT }} suppressHydrationWarning /> : null;
}

/**
 * `router.refresh()` on a strict page; nothing on a shared copy, where a soft
 * refresh would swap the twin's route tree for the strict one and remount the
 * page. Every caller's numbers have a live read (docs/security/page-cache.md).
 */
export function useSoftRefresh(): () => void {
  const router = useRouter();
  return useCallback(() => {
    if (sharedCopyBuiltAt() === null) router.refresh();
  }, [router]);
}
