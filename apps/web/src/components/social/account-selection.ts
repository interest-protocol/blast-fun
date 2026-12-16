import { rotateSession, sessionChanged } from "#web/lib/browser-session.ts";
import { withdrawalSwitchBlock } from "./coins/withdraw-attempt.ts";

const PREFERENCE = "blast_active_account";
let accountSwitch = new AbortController();

/** Capture the signal once per operation. A new session gets a new controller. */
export let accountSwitchSignal = accountSwitch.signal;

export type AccountSession = "privy" | "wallet";

// Share the verification lock across the wallet trigger and its neighboring controls.
let verifyingSwitch = false;
let preview: import("./wallet-switch-preview").PendingSwitch | undefined;
export const accountSwitchPreview = () => preview;
const switchListeners = new Set<() => void>();

export function subscribeAccountSwitch(listener: () => void): () => void {
  switchListeners.add(listener);
  return () => { switchListeners.delete(listener); };
}

export function accountSwitchPending(): boolean {
  return verifyingSwitch || accountSwitch.signal.aborted;
}

export function setAccountSwitchVerifying(verifying: boolean, next?: typeof preview): void {
  preview = verifying ? next : undefined;
  verifyingSwitch = verifying;
  for (const listener of switchListeners) listener();
}

// An inactive wallet's Disconnect: its DELETE clears whichever wallet cookie it meets, so no wallet opens
// until it lands. Module state, so a closed and reopened menu still waits; not shown as "Switching wallets".
let endingWallet = false;

export function walletEndPending(): boolean {
  return endingWallet;
}

export function setWalletEnding(ending: boolean): void {
  endingWallet = ending;
  for (const listener of switchListeners) listener();
}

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

/** Only switches between already verified sessions can reuse the document. */
export function switchAccountSession(
  session: AccountSession | null,
  activate?: (session: AccountSession) => void,
): boolean {
  if (sessionChanged() || withdrawalSwitchBlock() || !rememberAccountSession(session)) {
    return false;
  }
  rotateSession();
  accountSwitch.abort();
  if (session && activate) {
    accountSwitch = new AbortController();
    accountSwitchSignal = accountSwitch.signal;
    // The provider releases the verification lock after committing the new scope.
    activate(session);
  } else {
    setAccountSwitchVerifying(false);
    window.location.reload();
  }
  return true;
}
