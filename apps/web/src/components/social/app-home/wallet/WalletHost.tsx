"use client";

import { useRouter } from "next/navigation";
import { Fragment, lazy, Suspense, useEffect, useState } from "react";

import type { PortfolioWalletProps } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioWallet.tsx";
import { PhoneWalletSheet } from "#web/components/blast-ui/blocks/home/wallet/PhoneWalletSheet.tsx";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { SpinnerRow } from "#web/components/blast-ui/kit/Spinner.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";

import { useSignInGate, useSocialViewer } from "../../SignInGate.tsx";
import { WalletFrame } from "./WalletFrame.tsx";
import { closeWallet, showWallet, useWallet, type WalletPlace } from "./wallet-store.ts";

// The forms, the QR code and the bridge are not part of a page's first load.
const loadWallet = () => import("./OpenWallet.tsx");
const OpenWallet = lazy(() => loadWallet().then(
  ({ OpenWallet }) => ({ default: OpenWallet }),
  () => ({ default: WalletUnavailable }),
));

/** A signed-in trader's wallet code is here before its press, once the page has settled. */
function warmWallet() {
  loadWallet().catch(() => undefined);
}

/** Only a failed download reaches this. A page that lost its code needs a reload. */
function WalletUnavailable({ place }: Readonly<{ place: WalletPlace }>) {
  useEffect(() => {
    closeWallet(place);
    kitToast({ text: "Your wallet couldn’t load", tone: "err", action: { label: "Reload page", onClick: () => window.location.reload() } }, { id: "wallet-code" });
  }, [place]);
  return null;
}

export type WalletHostProps = Readonly<{
  frame: "desktop" | "phone";
  /** Phone: the wallet sheet's money (the portfolio's `phone` props); null while it loads. */
  portfolio?: PortfolioWalletProps | null;
  /** Desktop: "drawer" renders just the open page's panel, for the portfolio drawer to show. */
  place?: WalletPlace;
  /** Whether the drawer is still open while its page animates out. */
  active?: boolean;
}>;

/**
 * The V2 Home wallet, opened with `openWallet`: the desktop dialog (Deposit, Withdraw, Bridge), the phone
 * wallet sheet and its flow sheets, or (`place="drawer"`) a page inside the desktop portfolio drawer. It reads the Blast wallet
 * once per open (no polling), sends a withdrawal on the V1 path (`runWithdraw` with the wallet's own
 * signer and the per-request receipt) and opens sign-in instead for a visitor.
 */
export function WalletHost({ frame, portfolio = null, place = "sheet", active = true }: WalletHostProps) {
  const wallet = useWallet();
  // Each host shows only the wallet opened in its place.
  const view = wallet.place === place ? wallet.view : null;
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const run = useShellActions();
  const router = useRouter();
  const signedIn = viewer.signedIn && !viewer.sessionPending;
  const open = view !== null && signedIn;

  // A visitor's wallet opener leads to sign-in.
  useEffect(() => {
    if (view === null || viewer.signedIn || viewer.sessionPending) return;
    showWallet(null);
    if (!run("openSignIn")) router.push(gate.signInHref);
  }, [view, viewer.signedIn, viewer.sessionPending, run, router, gate.signInHref]);

  useEffect(() => signedIn ? idleCode(warmWallet) : undefined, [signedIn]);

  // Mount the form and QR renderer on first use, then keep the last form for its exit animation.
  const [session, setSession] = useState(open ? 1 : 0);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) setSession((value) => value + 1);
  }

  if (!signedIn || session === 0) return null;
  return <Fragment key={session}>
    {frame === "phone" && place === "sheet" && <PhoneWalletSheet onAction={(next) => showWallet(next)} onOpenChange={(next) => { if (!next) closeWallet(place); }} open={view === "wallet"} wallet={portfolio} />}
    <Suspense fallback={<WalletFrame frame={frame} panel={() => <SpinnerRow label="Loading your wallet" />} place={place} view={view} />}>
      <OpenWallet active={active} frame={frame} place={place} view={view} />
    </Suspense>
  </Fragment>;
}
