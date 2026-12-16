"use client";

import { useState, useSyncExternalStore } from "react";

import { accountSwitchPending, subscribeAccountSwitch } from "./account-selection";
import { useSocialViewer } from "./SignInGate";

import type { HeaderAccountState } from "../blast-ui/header-account-state.ts";
export type { HeaderAccountState } from "../blast-ui/header-account-state.ts";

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

/**
 * The session the shell's desktop header reads: the server seed first, so a reader we already know
 * is signed in has their account menu in the first rendered frame. The balance and active address wait
 * for the verified portfolio. The live state only decides a guest from a guest whose sign-in is still
 * in flight, which the seed cannot know.
 */
export function shellHeaderSession(
  seed: Readonly<{ signedIn: boolean; viewerLoading?: boolean }>,
  live: Readonly<{ state: HeaderAccountState; switchingWallet: boolean }>,
): Readonly<{ accountState: HeaderAccountState; switchingWallet: boolean; signedIn: boolean }> {
  if (live.state === "guest-pending") {
    return { accountState: live.state, signedIn: false, switchingWallet: live.switchingWallet };
  }
  const accountState = seed.viewerLoading ? "loading" : seed.signedIn ? "signed-in" : "guest";
  return { accountState, signedIn: seed.signedIn, switchingWallet: live.switchingWallet };
}
