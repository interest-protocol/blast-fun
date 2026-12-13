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
 * is signed in has their wallet and avatar in the first rendered frame rather than a skeleton that
 * resolves a moment later. The live state only decides a guest from a guest whose sign-in is still
 * in flight, which the seed cannot know.
 */
export function shellHeaderSession(
  seed: Readonly<{ signedIn: boolean; viewerLoading?: boolean }>,
  live: Readonly<{ state: HeaderAccountState; switchingWallet: boolean }> | undefined,
): Readonly<{ accountState: HeaderAccountState; switchingWallet: boolean; signedIn: boolean }> {
  const accountState: HeaderAccountState = seed.viewerLoading
    ? "loading"
    : seed.signedIn ? "signed-in" : live?.state ?? "guest";
  return { accountState, signedIn: seed.signedIn, switchingWallet: live?.switchingWallet ?? false };
}
