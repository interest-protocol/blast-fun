import type { SocialMeAccount } from "@blast/core/modules/social/contracts/me.ts";

import { reloadAfterWithdrawal, withdrawalSwitchBlock } from "./coins/withdraw-attempt.ts";

const PREFERENCE = "blast_active_account";
const accountSwitch = new AbortController();

/** Cancels work from the old account while the browser reloads. */
export const accountSwitchSignal = accountSwitch.signal;

/** A signature returned after a menu switch cannot authorize work in the new session. */
export async function signForActiveAccount<T>(sign: () => Promise<T>): Promise<T> {
  const check = () => {
    if (accountSwitchSignal.aborted) throw new Error("Your active wallet changed. Review again.");
  };
  check();
  const result = await sign();
  check();
  return result;
}

export type AccountSession = "privy" | "wallet";

/** A non-secret preference. Authentication still requires the chosen session. */
export function selectedAccountSession(cookie: string): AccountSession | null {
  const selection = cookie.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${PREFERENCE}=`))?.slice(PREFERENCE.length + 1);
  return selection === "privy" || selection === "wallet" ? selection : null;
}

export function rememberAccountSession(session: AccountSession | null): boolean {
  const setting = session ?? "; Max-Age=0";
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  try {
    document.cookie = `${PREFERENCE}=${setting}; Path=/; SameSite=Lax${secure}`;
    return selectedAccountSession(document.cookie) === session;
  } catch {
    return false;
  }
}

export function switchAccountSession(session: AccountSession): boolean {
  if (withdrawalSwitchBlock() || !rememberAccountSession(session)) {
    return false;
  }
  reloadForAccountChange();
  return true;
}

export function reloadForAccountChange(): void {
  accountSwitch.abort();
  // Start the selected account with a fresh server render, query cache, and transaction forms.
  reloadAfterWithdrawal(() => window.location.reload());
}

/** What the Accounts menu puts below its live sessions: the account's other sign-in, or an offer to add one. */
export type BlastAccountOffer = "signed-out" | "add";

/**
 * The Blast account entry a wallet session belongs with, or null for none.
 * The account's own sign-in methods decide this, not whether Privy holds a
 * session in this browser: an account that signs in with X or Google is
 * already there, so the menu shows that sign-in signed out of this browser
 * instead of offering to add an account the trader already has
 * (Jose, 2026-12-11). `hasXOrGoogleSignIn` undefined or null means the account
 * has not loaded, or came from a server without the field (where `me` leaves it
 * out), so neither entry is offered rather than the wrong one.
 */
export function blastAccountOffer(state: Readonly<{
  active: AccountSession;
  privyReady: boolean;
  privySignedIn: boolean;
  hasXOrGoogleSignIn: boolean | null | undefined;
}>): BlastAccountOffer | null {
  if (state.active !== "wallet" || !state.privyReady || state.privySignedIn || state.hasXOrGoogleSignIn == null) {
    return null;
  }
  return state.hasXOrGoogleSignIn ? "signed-out" : "add";
}

/**
 * How the account's X or Google sign-in reads in the menu: the method as its
 * name, the X handle and the embedded wallet's address. A handle means X; an
 * account with none is named for itself, because `me` does not say which of
 * the two it is. The live row names the method Privy verified last and takes
 * its address from Privy's own user, so a rare account with an X handle and a
 * newer Google sign-in, or with two embedded addresses, reads differently
 * there.
 */
export function blastAccountEntry(
  account: Pick<SocialMeAccount, "x_handle" | "wallets"> | null,
): Readonly<{ name: string; handle: string | null; address: string | null }> {
  const handle = account?.x_handle ?? null;
  return {
    name: handle === null ? "Blast account" : "X",
    handle,
    address: account?.wallets.find((wallet) => wallet.kind === "embedded")?.address ?? null,
  };
}
