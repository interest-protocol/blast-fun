"use client";

import { useQuery } from "@tanstack/react-query";
import { Component, lazy, Suspense, useMemo, useState, type ReactNode } from "react";

import { BridgeView } from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";
import type { AddressProblem } from "#web/components/blast-ui/blocks/home/wallet/WalletDeposit.tsx";
import { answerInTime } from "#web/lib/answer-in-time.ts";

import { useBridge } from "../../bridge/bridge-context.tsx";
import { walletCoinViews } from "../../coins/coin-model.ts";
import { walletQuery } from "../../queries.ts";
import { useOpenSignIn, useSocialViewer } from "../../SignInGate.tsx";
import { BRIDGE_IDLE, bridgeStartingView } from "./bridge-starting.ts";

export type BridgePanelProps = {
  frame: "desktop" | "phone";
  /** The bridge arrived and the person pressed Done: close the wallet. */
  onDone?: () => void;
  /** Why the wallet has no address yet, once waiting alone won't bring one. */
  addressProblem?: AddressProblem | null;
};

// The Mayan SDK, ethers and web3.js load only when someone opens the Bridge tab.
// A download that hangs ends as a failed one, whose button tries again.
const CODE_WAIT_MS = 30_000;
const loadLive = () => answerInTime(() => import("./BridgeLive.tsx"), CODE_WAIT_MS, "Bridge took too long to load.");
// Shared across opens, so a reopened tab does not suspend again.
let lazyLive = lazy(loadLive);
const noToken = async () => null;

/**
 * The Bridge tab of the V2 Home wallet: the V1 bridge card's model, quote, guard and signing on Mayan, drawn
 * with the board's markup. Mount it while the tab shows; unmounting it stops every Mayan read it started.
 */
export function BridgePanel({ onDone, addressProblem }: BridgePanelProps) {
  const enabled = useBridge();
  const viewer = useSocialViewer();
  const signIn = useOpenSignIn();
  // The wallet's own read: shared by query key, so this adds nothing while the wallet has it.
  const wallet = useQuery({ ...walletQuery(viewer.getAccessToken ?? noToken), enabled: enabled && viewer.signedIn });
  const coins = useMemo(() => walletCoinViews(wallet.data ?? null), [wallet.data]);
  const [Live, setLive] = useState(() => lazyLive);
  if (!enabled) return <BridgeView on={BRIDGE_IDLE} view={bridgeStartingView("off")} />;
  const retry = () => {
    lazyLive = lazy(loadLive);
    setLive(() => lazyLive);
  };
  return (
    <ChunkBoundary onRetry={retry}>
      <Suspense fallback={<BridgeView on={BRIDGE_IDLE} view={bridgeStartingView("loading")} />}>
        <Live
          addressProblem={addressProblem}
          blastAddress={wallet.data?.address ?? null}
          coins={coins}
          onDone={onDone}
          onSignIn={signIn}
          signedIn={viewer.signedIn && !viewer.sessionPending}
        />
      </Suspense>
    </ChunkBoundary>
  );
}

/** A failed download (offline, a new deploy) or render stays inside the tab, with a way to try again. */
class ChunkBoundary extends Component<Readonly<{ onRetry: () => void; children: ReactNode }>, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("Bridge failed to load", error);
  }

  retry = () => {
    this.props.onRetry();
    this.setState({ failed: false });
  };

  render() {
    if (!this.state.failed) return this.props.children;
    return <BridgeView on={BRIDGE_IDLE} view={bridgeStartingView("failed", this.retry)} />;
  }
}
