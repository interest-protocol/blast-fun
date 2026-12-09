import { withdrawalSwitchBlock } from "./coins/withdraw-attempt.ts";

const PREFERENCE = "blast_active_account";
const accountSwitch = new AbortController();

/** Cancels work from the old account while the browser reloads. */
export const accountSwitchSignal = accountSwitch.signal;

export type AccountSession = "privy" | "wallet";

// Share the verification lock across the wallet trigger and its neighboring controls.
let verifyingSwitch = false;
const switchListeners = new Set<() => void>();

export function subscribeAccountSwitch(listener: () => void): () => void {
  switchListeners.add(listener);
  return () => { switchListeners.delete(listener); };
}

export function accountSwitchPending(): boolean {
  return verifyingSwitch || accountSwitchSignal.aborted;
}

export function setAccountSwitchVerifying(verifying: boolean): void {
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

/** Reloads this tab into `session`; null drops the choice, so the browser's live sessions decide (none: signed out). */
export function switchAccountSession(session: AccountSession | null): boolean {
  if (withdrawalSwitchBlock() || !rememberAccountSession(session)) {
    return false;
  }
  accountSwitch.abort();
  setAccountSwitchVerifying(false);
  // Start the selected account with a fresh server render, query cache, and transaction forms.
  window.location.reload();
  return true;
}
