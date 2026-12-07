"use client";

import { lazy, Suspense, useMemo, type ReactNode } from "react";

import { LoadingIndicator } from "#web/components/blast-ui/LoadingIndicator.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { SignInLink } from "#web/components/social/SignInGate.tsx";
import { useWalletSession } from "#web/components/social/WalletSession.tsx";
import { ActiveSessionSignerProvider, useCoinTradeWallet } from "./ActiveSessionSignerProvider";
import type { SignerKind } from "./action-machine";
import { LaunchpadSignerProvider } from "./LaunchpadSignerProvider";

// Loaded on the first signer request, never for public readers.
const LaunchpadWalletBridge = lazy(() => import("./LaunchpadWalletBridge"));

type Props = Readonly<{ privyAppId: string | null; network: string; nonce: string; children: ReactNode; withSignIn?: boolean; createWalletOnConnect?: boolean }>;

/** Every action inside a selected Blast session uses its signer, including during recovery. */
export function LaunchpadWalletSignerProvider(props: Props) {
  const session = useWalletSession();
  if (session.available) {
    return (
      <ActiveSessionSignerProvider network={props.network} createWalletOnConnect={props.createWalletOnConnect}>
        {props.withSignIn ? <SessionAction>{props.children}</SessionAction> : props.children}
      </ActiveSessionSignerProvider>
    );
  }
  return <GuestSignerProvider {...props} />;
}

/** The trade rail provides its own sign-in and retry controls. */
function SessionAction({ children }: Readonly<{ children: ReactNode }>) {
  const wallet = useCoinTradeWallet();
  return (
    <>
      {wallet?.pending && <LoadingIndicator label="Loading wallet" />}
      {!wallet?.pending && !wallet?.signedIn && <SignInLink variant="primary" />}
      {wallet?.problem && <p role="status"><DiagnosticText message={wallet.problem} /> <Button onClick={wallet.retry}>Retry</Button></p>}
      <div hidden={!wallet?.signedIn}>{children}</div>
    </>
  );
}

/** Standalone launchpad embeds without the Blast account menu can connect a wallet on demand. */
function GuestSignerProvider({ privyAppId, network, nonce, children }: Props) {
  const kinds = useMemo<readonly SignerKind[]>(() => (privyAppId ? ["privy", "wallet"] : ["wallet"]), [privyAppId]);
  return (
    <LaunchpadSignerProvider
      kinds={kinds}
      renderBridge={(register) => (
        <Suspense fallback={null}>
          <LaunchpadWalletBridge register={register} privyAppId={privyAppId} network={network} nonce={nonce} />
        </Suspense>
      )}
    >
      {children}
    </LaunchpadSignerProvider>
  );
}
