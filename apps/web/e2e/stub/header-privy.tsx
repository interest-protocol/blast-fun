"use client";

import { useEffect } from "react";

import type { PrivyRuntime } from "#web/components/auth/privy-session.ts";
import type { PrivySessionRuntimeProps } from "#web/components/presale/providers/PrivySessionRuntime.tsx";

import { ALTERNATE_ADDRESS, ALTERNATE_COOKIE, ALTERNATE_DID, ALTERNATE_TOKEN, PRIVY_HOLD } from "./header-account.ts";

const unavailable = async () => { throw new Error("Outside the local header fixture"); };
const signedOut: PrivyRuntime = {
  authenticated: false, user: null, getAccessToken: async () => null, logout: async () => {},
  login: () => { throw new Error("Outside the local header fixture"); },
  initOAuth: unavailable, createWallet: unavailable, openSuiRecovery: unavailable, signRawHash: unavailable, suiSigner: () => null, enableWallets() {},
};

/** Replaces the third-party SDK only in the opt-in loopback header tests. */
export default function HeaderPrivyFixture({ start }: PrivySessionRuntimeProps) {
  useEffect(() => {
    const alternate = document.cookie.split("; ").includes(`${ALTERNATE_COOKIE}=1`);
    const missingSigner = document.cookie.split("; ").includes("blast_e2e_missing_signer=1");
    const user = {
      id: ALTERNATE_DID,
      twitter: missingSigner ? { username: "fixture_x" } : undefined,
      linkedAccounts: missingSigner ? [] : [{
        type: "wallet", address: ALTERNATE_ADDRESS, chainType: "sui", connectorType: "embedded",
        walletClientType: "privy", imported: false, id: "local", recoveryMethod: "privy-v2",
      }],
    } as PrivyRuntime["user"];
    const publish = () => start.publish(alternate ? {
      ...signedOut, authenticated: true, user, getAccessToken: async () => ALTERNATE_TOKEN,
      logout: async () => start.publish(signedOut),
    } : signedOut);
    if (document.cookie.split("; ").includes(`${PRIVY_HOLD}=1`)) window.addEventListener(PRIVY_HOLD, publish, { once: true });
    else publish();
    return () => {
      window.removeEventListener(PRIVY_HOLD, publish);
      start.publish(null);
    };
  }, [start]);
  return null;
}
