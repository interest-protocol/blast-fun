"use client";

// The production wallet bridge. It is loaded and mounted only after a
// launchpad action asks for a signer, so public readers never initialize
// Privy or a wallet connection. The owner pilot checks the authenticated
// Blast wallet before selecting an embedded Sui key. Direct wallets stay independent.

import { normalizeSuiAddress } from "@mysten/sui/utils";
import type { User } from "@privy-io/react-auth";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { startPrivy, usePrivyLoginEvents, usePrivySession } from "#web/components/auth/privy-session.ts";
import { PrivySessionProvider, usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";

import { findEmbeddedSuiWallet, hasPinnedPrimary } from "#web/components/mission-control/privy-embedded-wallet.ts";
import { fetchWalletIdentity } from "#web/components/social/coins/coins-client.ts";
import { requirePrivyAccessToken } from "#web/components/social/use-active-privy-session.ts";

import type { SignerKind } from "./action-machine";
import {
  connectDirectWalletSigner,
  connectPrivySigner,
  currentDirectWalletSigner,
  currentPrivySigner,
  type DirectWalletState,
} from "./bridge-signers";
import { launchpadDAppKit, type LaunchpadDAppKit } from "./launchpad-dapp-kit";

import type { RegisterSignerBridge, SignerBridge } from "./launchpad-signer-provider-model";
import type { LaunchpadSigner } from "./signer";

type Part = Readonly<{ current(): LaunchpadSigner | null; connect(): Promise<LaunchpadSigner> }>;
type PartReady = (kind: SignerKind, part: Part) => void;

function useLatest<Value>(value: Value) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

function WalletPart({
  onReady,
  network,
  dAppKit,
}: Readonly<{ onReady: PartReady; network: string; dAppKit: LaunchpadDAppKit }>) {
  useEffect(() => {
    type Connection = ReturnType<typeof dAppKit.stores.$connection.get>;
    const state = (): DirectWalletState<NonNullable<Connection["wallet"]>, NonNullable<Connection["account"]>> => ({
      ...dAppKit.stores.$connection.get(),
      wallets: dAppKit.stores.$wallets.get(),
      network,
      connect: async (wallet) => (await dAppKit.connectWallet({ wallet })).accounts,
      sign: (transaction, account) => dAppKit.signTransaction({ transaction, account, network }),
      signPersonalMessage: async (message, account) =>
        (await dAppKit.signPersonalMessage({ message, account, network })).signature,
    });
    const trackAccount = (signer: LaunchpadSigner): LaunchpadSigner => ({
      ...signer,
      isConnectedAccount: () => {
        const { account } = dAppKit.stores.$connection.get();
        return Boolean(account && signer.address === normalizeSuiAddress(account.address) && account.chains.some((chain) => chain === signer.chain));
      },
    });
    onReady("wallet", {
      current: () => {
        const signer = currentDirectWalletSigner(state());
        return signer && trackAccount(signer);
      },
      connect: async () => trackAccount(await connectDirectWalletSigner(state())),
    });
  }, [dAppKit, network, onReady]);
  return null;
}

function PrivyPart({ onReady, network }: Readonly<{ onReady: PartReady; network: string }>) {
  const session = usePrivySession();
  const pendingLogin = useRef<{
    resolve: (user: User) => void;
    reject: (error: Error) => void;
  } | null>(null);
  usePrivyLoginEvents((event) => {
    if (event.kind === "login" && !hasPinnedPrimary(event.user)) {
      pendingLogin.current?.resolve(event.user);
      pendingLogin.current = null;
    } else if (event.kind === "login-error") {
      pendingLogin.current?.reject(new Error(`Privy sign-in did not finish (${event.code}).`));
      pendingLogin.current = null;
    }
  });
  const latest = useLatest(session.runtime);
  const { load } = session;
  // This bridge mounts for a signer request: start Privy's SDK now.
  useEffect(() => {
    load().catch(() => undefined); // `connect` and signing report a failed load.
  }, [load]);
  // A signed-out visitor gets every wallet, including mobile pairing, as soon as Privy starts:
  // it builds the WalletConnect entries asynchronously, so they must not wait for login.
  // A signed-in trader never opens the picker, so WalletConnect stays off.
  const runtime = session.runtime;
  const primary = useRef<{ userId: string; address: string } | undefined>(undefined);
  const activeDid = runtime?.authenticated ? runtime.user?.id : null;
  useLayoutEffect(() => {
    primary.current = undefined;
    return () => { primary.current = undefined; };
  }, [activeDid]);
  // Privy can report a completed login before its bearer token reaches the runtime.
  useEffect(() => {
    if (runtime?.authenticated && runtime.user && hasPinnedPrimary(runtime.user)) {
      pendingLogin.current?.resolve(runtime.user);
      pendingLogin.current = null;
    }
  }, [runtime]);
  const enableWallets = runtime && !runtime.authenticated ? runtime.enableWallets : undefined;
  useEffect(() => enableWallets?.("picker"), [enableWallets]);

  useEffect(() => {
    const started = async () => latest.current ?? startPrivy(load);
    function activeSession(userId: string) {
      const current = latest.current;
      if (!current?.authenticated || current.user?.id !== userId) throw new Error("The active account changed.");
      return current;
    }
    const state = {
      network,
      verifyPrimary: async (userId: string) => {
        const result = await fetchWalletIdentity({
          getAccessToken: () => requirePrivyAccessToken(activeSession(userId).getAccessToken),
        });
        const current = activeSession(userId);
        if (result.status !== "ok" || result.body.signer !== "privy" || !result.body.address ||
            !findEmbeddedSuiWallet(current.user, result.body.address)) {
          throw new Error("Your main Sui wallet could not be verified. Try again.");
        }
        primary.current = { userId, address: result.body.address };
        return result.body.address;
      },
      ready: started,
      login: async () => {
        const privy = await started();
        return new Promise<User>((resolve, reject) => {
          pendingLogin.current = { resolve, reject };
          privy.login();
        });
      },
      createWallet: async () => {
        const current = await started();
        if (hasPinnedPrimary(current.user)) throw new Error("Your main wallet could not be verified.");
        return current.createWallet({ chainType: "sui" });
      },
      signRawHash: async (input: Parameters<NonNullable<typeof latest.current>["signRawHash"]>[0]) => {
        const current = await started();
        if (primary.current || hasPinnedPrimary(current.user)) {
          const verified = primary.current;
          if (!verified || input.address !== verified.address ||
              findEmbeddedSuiWallet(activeSession(verified.userId).user, verified.address)?.address !== input.address) {
            throw new Error("The active account changed.");
          }
          const result = await current.signRawHash(input);
          activeSession(verified.userId);
          if (primary.current !== verified) throw new Error("The active account changed.");
          return result;
        }
        return current.signRawHash(input);
      },
      accessToken: async () => (await started()).getAccessToken(),
    };
    onReady("privy", {
      current: () =>
        latest.current?.authenticated && (!primary.current || latest.current.user?.id === primary.current.userId)
          ? currentPrivySigner(state, latest.current.user, primary.current?.address)
          : null,
      connect: () => {
        primary.current = undefined;
        return connectPrivySigner(state);
      },
    });
  }, [latest, load, network, onReady]);
  return null;
}

/** Mounts Privy (when configured) and a launchpad dApp Kit for `network`, then registers one signer bridge. */
export default function LaunchpadWalletBridge({
  register,
  privyAppId,
  network,
  nonce,
}: Readonly<{
  register: RegisterSignerBridge;
  privyAppId: string | null;
  network: string;
  nonce: string;
}>) {
  const [dAppKit] = useState(() => launchpadDAppKit(network));
  // Inside the page's Privy session, the bridge signs with that one session.
  const sessionMounted = usePrivySessionMounted();
  const parts = useRef<Partial<Record<SignerKind, Part>>>({});
  const lastKind = useRef<SignerKind | null>(null);
  const onReady = useCallback<PartReady>(
    (kind, part) => {
      parts.current[kind] = part;
      if (!parts.current.wallet || (privyAppId && !parts.current.privy)) return;
      const bridge: SignerBridge = {
        current: () =>
          lastKind.current ? (parts.current[lastKind.current]?.current() ?? null) : null,
        async connect(requestedKind) {
          const requested = parts.current[requestedKind];
          if (!requested) throw new Error("This signer is not available here.");
          const signer = await requested.connect();
          lastKind.current = requestedKind;
          return signer;
        },
      };
      register(bridge);
    },
    [privyAppId, register],
  );
  useEffect(() => () => register(null), [register]);

  return (
    <>
      <WalletPart onReady={onReady} network={network} dAppKit={dAppKit} />
      {privyAppId ? (
        sessionMounted ? (
          <PrivyPart onReady={onReady} network={network} />
        ) : (
          <PrivySessionProvider appId={privyAppId} nonce={nonce}>
            <PrivyPart onReady={onReady} network={network} />
          </PrivySessionProvider>
        )
      ) : null}
    </>
  );
}
