/** What signed this tab's account in: a wallet session, a Privy (X or Google) session, or nothing yet. */
export type ViewerSession = "wallet" | "privy" | null;

/**
 * This account's session in this tab, from the viewer's `sessionIdentity` ("wallet", a Privy DID, "" while
 * pending, absent when signed out). Use it instead of Privy's own `authenticated`, which describes this
 * browser and can be true for another account: X signed in to account A while Slush runs account B here.
 */
export function viewerSession(viewer: Readonly<{ sessionIdentity?: string | null }>): ViewerSession {
  const identity = viewer.sessionIdentity;
  if (identity === "wallet") return "wallet";
  return identity ? "privy" : null;
}
