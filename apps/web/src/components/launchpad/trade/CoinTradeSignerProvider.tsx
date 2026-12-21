"use client";

import { normalizeSuiAddress } from "@mysten/sui/utils";
import {
  createContext,
  use,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";

import { usePrivySession, type PrivyRuntime } from "#web/components/auth/privy-session.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { useWalletSession } from "#web/components/social/WalletSession.tsx";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import type { SocialWallet } from "@blast/core/modules/social/contracts/coins.ts";
import { walletCommitSigner, walletSignPersonalMessage } from "#web/components/social/commit/commit-signers.ts";

import { currentPrivySigner } from "../transaction/bridge-signers";
import { LaunchpadSignerSourceProvider } from "../transaction/LaunchpadSignerProvider";
import { LaunchpadWalletSignerProvider } from "../transaction/LaunchpadWalletSignerProvider";
import type { LaunchpadSigner } from "../transaction/signer";
import { createSessionSignerSource } from "./session-signer";
import { viewerSession } from "#web/components/social/viewer-session.ts";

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
  privyAppId: string | null;
  network: string;
  nonce: string;
  children: ReactNode;
}>;

export function CoinTradeSignerProvider(props: Props) {
  const session = useWalletSession();
  if (!session.available) return <LaunchpadWalletSignerProvider {...props} />;
  return <PrivyTradeSignerProvider {...props} />;
}

function PrivyTradeSignerProvider({ network, children }: Props) {
  const privy = usePrivySession();
  const viewer = useSocialViewer();
  const walletSession = viewerSession(viewer) === "wallet";
  const runtime = walletSession ? null : privy.runtime;
  const query = useActiveWallet();
  const wallet = query.isError ? null : query.wallet;
  const embeddedPending = !walletSession && !privy.ready;
  const signer = activeTradeSigner(wallet, runtime, network);
  const [session] = useState(createSessionSignerSource);
  useLayoutEffect(() => {
    session.update(signer);
  });
  useLayoutEffect(() => () => session.update(null), [session]);
  const pending = tradeWalletPending(
    viewer,
    query.isPending,
    wallet ?? null,
    embeddedPending,
  );
  const identity = signer
    ? `${viewer.sessionIdentity ?? ""}:${signer.kind}:${signer.address}:${signer.chain}`
    : "";
  return (
    <LaunchpadSignerSourceProvider source={session.source}>
      <WalletContext
        value={{
          signedIn: viewer.signedIn,
          pending,
          identity,
          address: signer?.address ?? null,
          network,
          problem:
            viewer.signedIn && !pending && !signer
              ? "Your Blast wallet could not load. Try again."
              : null,
          retry: () => void query.refetch(),
        }}
      >
        {children}
      </WalletContext>
    </LaunchpadSignerSourceProvider>
  );
}

export function useActiveTradeSigner() {
  const { wallet } = useActiveWallet();
  const { runtime } = usePrivySession();
  return activeTradeSigner(wallet, runtime, "mainnet");
}

function activeTradeSigner(wallet: SocialWallet | null, runtime: PrivyRuntime | null, network: string) {
  return canonicalSigner(wallet, embeddedTradeSigner(network, runtime, wallet));
}

function embeddedTradeSigner(
  network: string,
  runtime: PrivyRuntime | null,
  wallet: SocialWallet | null,
): LaunchpadSigner | null {
  if (!runtime?.authenticated || wallet?.signer !== "privy" || !wallet.address) {
    return null;
  }
  try {
    return currentPrivySigner(
      { network, signRawHash: runtime.signRawHash, accessToken: runtime.getAccessToken },
      runtime.user,
      wallet.address,
    );
  } catch {
    // An incomplete embedded wallet must show recovery without crashing the coin page.
    return null;
  }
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
        signTransaction: async (bytes) => {
          const signed = await direct.signTransaction(bytes);
          if (typeof signed === "string")
            throw new Error(
              "The wallet did not return its signed transaction bytes.",
            );
          return signed;
        },
        signPersonalMessage: (message) => walletSignPersonalMessage(direct.address, message),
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
