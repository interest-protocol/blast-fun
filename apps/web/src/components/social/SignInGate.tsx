"use client";

import { ButtonBase } from "#web/components/blast-ui/ButtonBase.tsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type MouseEvent, type ReactNode } from "react";

import { clearViewerQueries } from "#web/lib/query/invalidate.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import type { HeaderSignIn } from "#web/components/blast-ui/HeaderSignIn.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { KitButtonLink } from "#web/components/blast-ui/kit/KitButton.tsx";

import { signInHref, viewerStoreKey } from "./sign-in-gate";
import type { AccessTokenSource } from "./viewer-state-client";
import { ViewerStateProvider } from "./ViewerState";
import { viewerSession } from "./viewer-session";

/**
 * Who is reading a social page. A visitor (not signed in) reads everything
 * but acts on nothing. A signed-in viewer's `callsign` (null until known)
 * keeps controls from offering to follow themselves, and it may carry the
 * session's `signOut` and its Privy access token source (`getAccessToken`),
 * for owner-only reads such as the portfolio.
 */
/**
 * Leaves this tab's wallet session after the server ended it, reloading the tab. `beforeReload` runs first with
 * whether the tab lands signed in (this browser's X or Google sign-in) or signed out.
 */
export type LeaveWallet = (beforeReload?: (landsSignedIn: boolean) => void) => Promise<void>;

export type SocialViewer = Readonly<{
  signedIn: boolean;
  sessionIdentity?: string;
  sessionPending?: boolean;
  signingOut?: boolean;
  callsign: string | null;
  signOut?: () => Promise<void>;
  /**
   * After the server ended this tab's wallet session (an unlink revoked it): leave only that session. Unlike
   * `signOut`, it never ends another session this browser holds (a Privy sign-in to another account, or a
   * wallet another tab opened since).
   */
  leaveWallet?: LeaveWallet;
  getAccessToken?: AccessTokenSource;
}>;

const VISITOR: SocialViewer = { signedIn: false, callsign: null };
const SocialViewerContext = createContext<SocialViewer>(VISITOR);
const ViewerScopeContext = createContext<() => () => boolean>(() => () => true);

/** Captures the committed viewer. The returned check survives a child route unmount. */
export function useCaptureViewerScope(): () => () => boolean {
  return useContext(ViewerScopeContext);
}

/**
 * Supplies the viewer to every gate below it. Without it every reader is a
 * visitor: `SocialSession` mounts it with the Privy session's state, access
 * token and logout. It also mounts the viewer-state store (follows and
 * reactions, `ViewerState.tsx`), active only for a signed-in viewer, which
 * calls the social routes with `getAccessToken` and starts fresh for another
 * callsign without remounting the page.
 */
export function SocialViewerProvider({
  signedIn,
  sessionPending = false,
  signingOut = false,
  sessionIdentity,
  callsign = null,
  accountId = null,
  getAccessToken,
  signOut,
  leaveWallet,
  children,
}: Readonly<{
  signedIn: boolean;
  sessionPending?: boolean;
  signingOut?: boolean;
  sessionIdentity?: string;
  callsign?: string | null;
  accountId?: string | null;
  getAccessToken?: AccessTokenSource;
  signOut?: () => Promise<void>;
  leaveWallet?: LeaveWallet;
  children: ReactNode;
}>) {
  const viewer = useMemo<SocialViewer>(
    () => ({ signedIn, sessionPending, signingOut, sessionIdentity: signedIn ? sessionIdentity : undefined, callsign: signedIn ? callsign : null, signOut, leaveWallet, getAccessToken }),
    [signedIn, sessionPending, signingOut, sessionIdentity, callsign, signOut, leaveWallet, getAccessToken],
  );
  const captureScope = useViewerQueryScope(signedIn, accountId ?? callsign, sessionIdentity);
  return (
    <SocialViewerContext value={viewer}>
      {/* Always mounted (no key), so signing in or out never remounts the page and its shell. */}
      <ViewerStateProvider
        active={signedIn && !sessionPending}
        getAccessToken={getAccessToken}
        resetKey={viewerStoreKey(signedIn, accountId ?? callsign, sessionIdentity)}
      >
        <ViewerScopeContext value={captureScope}>{children}</ViewerScopeContext>
      </ViewerStateProvider>
    </SocialViewerContext>
  );
}

/**
 * The server-state cache's viewer scope (OA-38): when a signed-in viewer
 * signs out or becomes another account, every viewer read
 * (`["blast","me",…]`) is dropped, so nothing one viewer read shows for
 * another. A visitor never reads any, and a callsign arriving for the same
 * session (null, then known) is the same viewer. A layout effect, so it runs
 * before the new viewer's reads subscribe, but after a child's layout effect:
 * a read a child starts in its own layout effect in the same commit is
 * cancelled here, and must read again (`readWalletOnce`).
 */
function useViewerQueryScope(signedIn: boolean, ownerId: string | null, sessionIdentity?: string): () => () => boolean {
  const client = useAppQueryClient();
  const previous = useRef<Readonly<{ signedIn: boolean; ownerId: string | null; sessionIdentity?: string }>>({ signedIn, ownerId, sessionIdentity });
  const generation = useRef(0);
  useLayoutEffect(() => () => { generation.current += 1; }, []);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { signedIn, ownerId: signedIn ? (ownerId ?? before.ownerId) : null, sessionIdentity };
    const signedOut = before.signedIn && !signedIn;
    const switched = before.signedIn && signedIn && before.ownerId !== null && ownerId !== null && before.ownerId !== ownerId;
    const principalChanged = before.sessionIdentity !== undefined && sessionIdentity !== undefined && before.sessionIdentity !== sessionIdentity;
    if (before.signedIn !== signedIn || switched || principalChanged) generation.current += 1;
    if (signedOut || switched || principalChanged) {
      // The first confirmed Privy principal can already have its own account query.
      const keepAccount = !signedOut && !switched && before.sessionIdentity === "" &&
        signedIn && viewerSession({ sessionIdentity }) === "privy";
      clearViewerQueries(client, keepAccount ? queryKeys.me.account(sessionIdentity) : undefined);
    }
  }, [client, signedIn, ownerId, sessionIdentity]);
  return useCallback(() => {
    const owner = generation.current;
    return () => generation.current === owner;
  }, []);
}

/** The current viewer (a visitor without a `SocialViewerProvider`). */
export function useSocialViewer(): SocialViewer {
  return useContext(SocialViewerContext);
}

/**
 * The viewer, where a gated tap sends a visitor (sign-in, returning to the
 * current path), and the link's click handler: under the app shell it opens
 * the sign-in sheet over the page instead (FEATURE-MAP §0.3); the link stays
 * the fallback (no shell, no JavaScript, a new tab).
 */
export function useSignInGate(): Readonly<{ signedIn: boolean; sessionPending: boolean; signInHref: string; openSignIn: (event: MouseEvent) => void }> {
  const { signedIn, sessionPending = false } = useContext(SocialViewerContext);
  const run = useShellActions();
  return {
    signedIn,
    sessionPending,
    signInHref: signInHref(usePublicPathname()),
    openSignIn: (event) => {
      if (sessionPending) { event.preventDefault(); return; }
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (run("openSignIn")) event.preventDefault();
    },
  };
}

/** The desktop header's Sign in: its page, and a plain press that opens the sheet over this one. Ctrl or Cmd still opens a new tab. */
export function useHeaderSignIn(): HeaderSignIn {
  const run = useShellActions();
  return {
    href: signInHref(usePublicPathname()),
    onClick: (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (run("openSignIn")) event.preventDefault();
    },
  };
}

/**
 * Opens sign-in from a button (no link to follow): the shell's sign-in sheet, or the `/sign-in` page when no
 * sheet is mounted (no Privy session).
 */
export function useOpenSignIn(): () => void {
  const run = useShellActions();
  const router = useRouter();
  const href = signInHref(usePublicPathname());
  return useCallback(() => {
    if (!run("openSignIn")) router.push(href);
  }, [run, router, href]);
}

/** Opens the sign-in sheet for a guest, and answers whether it did. Undefined for everyone else, also while the session is read. */
export function useGuestSignIn(): (() => boolean) | undefined {
  const { signedIn, sessionPending = false } = useSocialViewer();
  const run = useShellActions();
  return signedIn || sessionPending ? undefined : () => run("openSignIn");
}

/**
 * A control only a signed-in viewer can use (follow, react, "why", "Commit
 * too"). A visitor gets a link to `/sign-in?next=<current path>` with the
 * same label, which opens the sign-in sheet under the app shell; a signed-in
 * viewer gets a button that runs `onAction`.
 */
export function GatedAction({
  children,
  onAction,
  className,
}: Readonly<{ children: ReactNode; onAction?: () => void; className?: string }>) {
  const gate = useSignInGate();
  if (gate.sessionPending) return <ButtonBase className={className} disabled aria-busy="true">{children}</ButtonBase>;
  if (!gate.signedIn) {
    return (
      <Link className={className} href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} data-gated="sign-in">
        {children}
      </Link>
    );
  }
  return (
    <ButtonBase className={className} onClick={onAction}>
      {children}
    </ButtonBase>
  );
}

/** A signed-in viewer can still need a callsign before using their account. */
export function ContinueSetup() {
  const gate = useSignInGate();
  return <KitButtonLink href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} variant="primary">Continue setup</KitButtonLink>;
}

/** The sign-in link under every "Sign in to see…" message, returning to the current path; nothing once signed in. */
export function SignInLink() {
  const gate = useSignInGate();
  if (gate.signedIn || gate.sessionPending) return null;
  return <KitButtonLink href={gate.signInHref} onClick={gate.openSignIn} prefetch={false} variant="primary">Sign in</KitButtonLink>;
}
