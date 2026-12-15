"use client";

import { normalizeSuiAddress } from "@mysten/sui/utils";
import {
  createContext,
  use,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { diagnosticFor, PublicError } from "#web/lib/errors.ts";
import { usePrivySession, type PrivyRuntime } from "#web/components/auth/privy-session.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { signForActiveAccount } from "#web/components/social/account-selection.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import type { SocialWallet } from "@blast/core/modules/social/contracts/coins.ts";
import { walletCommitSigner } from "#web/components/social/commit/commit-signers.ts";

import { hasPinnedPrimary } from "#web/components/mission-control/privy-embedded-wallet.ts";
import { currentPrivySigner } from "./bridge-signers";
import { LaunchpadSignerSourceProvider } from "./LaunchpadSignerProvider";
import type { LaunchpadSigner } from "./signer";
import { createSessionSignerSource } from "../trade/session-signer";

type WalletState = Readonly<{
  signedIn: boolean;
  pending: boolean;
  identity: string;
  address: string | null;
  network: string;
  problem: string | null;
  retry(): void;
}>;
const WalletContext = createContext<WalletState | null>(null);
export const useCoinTradeWallet = () => use(WalletContext);

type Props = Readonly<{
  network: string;
  children: ReactNode;
  createWalletOnConnect?: boolean;
}>;

function canCreatePrimary(
  wallet: SocialWallet | null | undefined,
  runtime: PrivyRuntime | null,
  identity: string | null | undefined,
) {
  return wallet?.signer === "privy" && wallet.address === null &&
    runtime?.authenticated && runtime.user?.id === identity && !hasPinnedPrimary(runtime.user);
}

export function ActiveSessionSignerProvider({ network, children, createWalletOnConnect }: Props) {
  const privy = usePrivySession();
  const viewer = useSocialViewer();
  const query = useActiveWallet();
  const { wallet } = query;
  const runtime = wallet?.signer === "privy" ? privy.runtime : null;
  let embedded: LaunchpadSigner | null = null;
  if (runtime?.authenticated) {
    try {
      embedded = embeddedSigner(runtime, network, runtime.user, wallet?.address);
    } catch {
      // An incomplete embedded wallet must show recovery without crashing the coin page.
    }
  }
  const signer = canonicalSigner(wallet, embedded);
  const [session] = useState(createSessionSignerSource);
  const kind = wallet?.signer;
  const source = useMemo(() => ({ ...session.source, kinds: kind ? [kind] : [] }), [kind, session]);
  const canCreate = createWalletOnConnect && canCreatePrimary(wallet, runtime, viewer.sessionIdentity);
  useLayoutEffect(() => {
    const recover = canCreate && runtime ? async () => {
      const current = embeddedSigner(runtime, network, runtime.user);
      const candidate = current ?? embeddedSigner(runtime, network,
        (await signForActiveAccount(() => runtime.createWallet({ chainType: "sui" }))).user);
      const refreshed = await signForActiveAccount(() => query.refetch({ throwOnError: true }));
      if (refreshed.data?.signer !== "privy" || !candidate || !canonicalSigner(refreshed.data, candidate)) {
        throw new PublicError("Your publishing wallet could not be verified. Try again.", { code: "blast_wallet_missing" });
      }
      return candidate;
    } : undefined;
    session.update(signer, recover, viewer.sessionIdentity);
  });
  useLayoutEffect(() => () => session.update(null), [session]);
  const pending = tradeWalletPending(
    viewer,
    query.isPending,
    wallet,
    !privy.ready,
  );
  const identity = signer
    ? `${viewer.sessionIdentity ?? ""}:${signer.kind}:${signer.address}:${signer.chain}`
    : "";
  return (
    <LaunchpadSignerSourceProvider source={source}>
      <WalletContext
        value={{
          signedIn: viewer.signedIn,
          pending,
          identity,
          address: signer?.address ?? null,
          network,
          problem:
            viewer.signedIn && !pending && !signer && !canCreate
              ? diagnosticFor("Your Blast wallet could not load. Try again.", query.error, "blast_wallet_missing")
              : null,
          retry: () => void query.refetch(),
        }}
      >
        {children}
      </WalletContext>
    </LaunchpadSignerSourceProvider>
  );
}

function embeddedSigner(runtime: PrivyRuntime, network: string, user: PrivyRuntime["user"], verifiedAddress?: string | null) {
  return currentPrivySigner({
    network,
    signRawHash: (input) => signForActiveAccount(() => runtime.signRawHash(input)),
    accessToken: () => signForActiveAccount(runtime.getAccessToken),
  }, user, verifiedAddress);
}

function canonicalSigner(
  wallet: SocialWallet | null,
  embedded: LaunchpadSigner | null,
): LaunchpadSigner | null {
  if (wallet?.address) {
    if (
      wallet.signer === "privy" &&
      embedded &&
      normalizeSuiAddress(embedded.address) ===
        normalizeSuiAddress(wallet.address)
    )
      return embedded;
    if (wallet.signer === "wallet") {
      const direct = walletCommitSigner(wallet.address);
      return {
        kind: "wallet",
        label: "Blast wallet",
        address: direct.address,
        chain: "sui:mainnet",
        // The session's wallet read says whether Blast's gas pays (owner ruling 2026-11-20).
        sponsored: wallet.fee === "sponsored",
        signPersonalMessage: async (message) => {
          const { signSessionMessage } = await import("#web/components/sign-in/sui-wallet-signer.ts");
          return signSessionMessage(direct.address, message);
        },
        signTransaction: async (bytes) => {
          const signed = await direct.signTransaction(bytes);
          if (typeof signed === "string")
            throw new Error(
              "The wallet did not return its signed transaction bytes.",
            );
          return signed;
        },
      };
    }
  }
  return null;
}

function tradeWalletPending(
  viewer: Pick<
    ReturnType<typeof useSocialViewer>,
    "sessionPending" | "signedIn"
  >,
  queryPending: boolean,
  wallet: SocialWallet | null,
  embeddedPending: boolean,
): boolean {
  return Boolean(
    viewer.sessionPending ||
      (viewer.signedIn &&
        (queryPending || (wallet?.signer === "privy" && embeddedPending))),
  );
}
