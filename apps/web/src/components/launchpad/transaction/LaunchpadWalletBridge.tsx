"use client";

// The production wallet bridge. It is loaded and mounted only after a
// launchpad action asks for a signer, so public readers never initialize
// Privy or a wallet connection. Every embedded Sui connection requires
// Blast's signed-in wallet identity. Direct wallets stay independent.

import { normalizeSuiAddress } from "@mysten/sui/utils";
import type { User } from "@privy-io/react-auth";
import { useCallback, useEffect, useRef, useState } from "react";
import { startPrivy, usePrivyLoginEvents, usePrivySession } from "#web/components/auth/privy-session.ts";
import { PrivySessionProvider, usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";

import { findEmbeddedSuiWallet } from "#web/components/mission-control/privy-embedded-wallet.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { walletIdentityQuery, walletIdentityScope } from "#web/components/social/queries.ts";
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
  useEffect(() => {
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
  const client = useAppQueryClient();
  const pendingLogin = useRef<{
    resolve: (user: User) => void;
    reject: (error: Error) => void;
  } | null>(null);
  usePrivyLoginEvents((event) => {
    if (event.kind === "login-error") {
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
  // Privy's login event can arrive before its bearer token and user reach the active session.
  useEffect(() => {
    if (runtime?.authenticated && runtime.user && pendingLogin.current) {
      pendingLogin.current.resolve(runtime.user);
      pendingLogin.current = null;
    }
  }, [runtime]);
  const enableWallets = runtime && !runtime.authenticated ? runtime.enableWallets : undefined;
  useEffect(() => enableWallets?.("picker"), [enableWallets]);

  useEffect(() => {
    const started = async () => latest.current ?? startPrivy(load);
    let primary: { userId: string; address: string } | undefined;
    function ownsSession(userId: string) {
      return latest.current?.authenticated && latest.current.user?.id === userId;
    }
    async function verifyPrimary(userId: string) {
      const session = await started();
      if (!ownsSession(userId)) {
        throw new Error("The active account changed.");
      }

      const scope = walletIdentityScope({ sessionIdentity: userId, callsign: null });
      const identity = await client.fetchQuery({
        ...walletIdentityQuery(scope, () => requirePrivyAccessToken(session.getAccessToken)),
        staleTime: 0,
      });
      if (!ownsSession(userId) || identity.signer !== "privy") {
        throw new Error("The active account changed.");
      }

      primary = identity.address ? { userId, address: identity.address } : undefined;
      return identity.address;
    }
    const state = {
      network,
      ready: started,
      verifyPrimary,
      login: async () => {
        const privy = await started();
        return new Promise<User>((resolve, reject) => {
          pendingLogin.current = { resolve, reject };
          privy.login();
        });
      },
      createWallet: async () => (await started()).createWallet({ chainType: "sui" }),
      signRawHash: async (input: Parameters<NonNullable<typeof latest.current>["signRawHash"]>[0]) => {
        const session = await started();
        if (!primary || !ownsSession(primary.userId) || input.address !== primary.address ||
          findEmbeddedSuiWallet(session.user, primary.address)?.address !== input.address) {
          throw new Error("The active account changed.");
        }
        return session.signRawHash(input);
      },
      accessToken: async () => (await started()).getAccessToken(),
    };
    onReady("privy", {
      current: () => {
        if (!primary || !latest.current?.authenticated || !ownsSession(primary.userId)) {
          return null;
        }
        return currentPrivySigner(state, latest.current.user, primary.address);
      },
      connect: () => {
        primary = undefined;
        return connectPrivySigner(state);
      },
    });
  }, [client, latest, load, network, onReady]);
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
