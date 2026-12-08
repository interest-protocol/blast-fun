"use client";

import { useState, useSyncExternalStore } from "react";

import { accountSwitchPending, subscribeAccountSwitch } from "./account-selection";
import { useSocialViewer } from "./SignInGate";

export type HeaderAccountState = "loading" | "guest" | "guest-pending" | "signed-in";

const notSwitching = () => false;

export function useAccountSwitchPending() {
  return useSyncExternalStore(subscribeAccountSwitch, accountSwitchPending, notSwitching);
}

/** A confirmed guest keeps the sign-in trigger until the new account details are ready. */
export function useHeaderAccountState(detailsPending = false): HeaderAccountState {
  const { signedIn, sessionPending, signingOut } = useSocialViewer();
  const pending = Boolean(sessionPending) || detailsPending;
  const [wasGuest, setWasGuest] = useState(false);
  if (signingOut) return "loading";
  if (pending) return wasGuest ? "guest-pending" : "loading";
  if (wasGuest === signedIn) setWasGuest(!signedIn);
  return signedIn ? "signed-in" : "guest";
}
