"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { releaseHeldSeeds, SEED_STALE_ATTRIBUTE, SEED_STALE_BOOT_SCRIPT, setSharedCopy, sharedCopyBuiltAt } from "./shared-copy.ts";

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

function watchHold(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: [SEED_STALE_ATTRIBUTE] });
  return () => observer.disconnect();
}

/**
 * True while an old shared copy holds its seeded numbers. CSS hides held
 * figures from sight and the accessibility tree, but not hidden text an
 * `aria-describedby` points at: a describer with seeded figures drops that
 * reference while this is true.
 */
export function useSeedHeld(): boolean {
  return useSyncExternalStore(watchHold, () => document.documentElement.hasAttribute(SEED_STALE_ATTRIBUTE), () => false);
}

/**
 * `router.refresh()` on a strict page; nothing on a shared copy, where a soft
 * refresh would swap the twin's route tree for the strict one and remount the
 * page. Every caller's numbers have a live read (see the header of
 * apps/web/src/lib/web-security/page-cache.ts).
 */
export function useSoftRefresh(): () => void {
  const router = useRouter();
  return useCallback(() => {
    if (sharedCopyBuiltAt() === null) router.refresh();
  }, [router]);
}
