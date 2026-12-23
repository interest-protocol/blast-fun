"use client";

import { useCallback, useState } from "react";

import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import type { AppShellProps } from "#web/components/blast-ui/AppShell.tsx";

export type HeaderSession = Required<Pick<AppShellProps, "signedIn" | "viewer" | "viewerLoading" | "viewerError">>;

/** Use the verified server answer only until the browser's first session resolution. */
export function useHeaderSession(
  initial: HeaderSession | null,
  live: HeaderSession,
  signOut?: () => Promise<void>,
): HeaderSession & Pick<AppShellProps, "onSignOut"> {
  const hydrated = useHydrated();
  const [resolved, setResolved] = useState(hydrated);
  if (!resolved && !live.viewerLoading) setResolved(true);
  const onSignOut = useCallback(async () => {
    await signOut?.();
    setResolved(true);
  }, [signOut]);
  return { ...(!resolved && live.viewerLoading && initial ? initial : live), onSignOut: signOut ? onSignOut : undefined };
}

/** Keep the callsign the server read only until the browser first knows who is signed in. */
export function usePendingCallsign(initial: HeaderSession | null, pending: boolean): string | null {
  const hydrated = useHydrated();
  const [served, setServed] = useState(() => hydrated ? null : initial?.viewer?.callsign ?? null);
  if (served !== null && !pending) setServed(null);
  return pending ? served : null;
}

export type HeaderProfileSeed = Readonly<{ sessionIdentity: string; avatarUrl: string }>;

/** Keep the request's photo only for the initial hydration of that account. */
export function usePendingHeaderAvatar(
  initial: HeaderProfileSeed | null,
  { loading, signingOut, sessionIdentity }: Readonly<{ loading: boolean; signingOut?: boolean; sessionIdentity?: string }>,
): string | null {
  const hydrated = useHydrated();
  const [seed, setSeed] = useState(() => hydrated ? null : initial);
  if (!seed) return null;
  if (!loading || signingOut || (sessionIdentity && sessionIdentity !== seed.sessionIdentity)) {
    setSeed(null);
    return null;
  }
  return seed.avatarUrl;
}
