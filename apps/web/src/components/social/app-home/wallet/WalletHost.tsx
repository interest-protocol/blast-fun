"use client";

import clsx from "clsx";
import { useRouter } from "next/navigation";
import { Fragment, lazy, Suspense, useEffect, useEffectEvent, useState, type LazyExoticComponent } from "react";

import type { PortfolioWalletProps } from "#web/components/blast-ui/blocks/home/portfolio/PortfolioWallet.tsx";
import { SellAllSheet } from "#web/components/blast-ui/blocks/home/portfolio/SellAllSheet.tsx";
import { PhoneWalletSheet } from "#web/components/blast-ui/blocks/home/wallet/PhoneWalletSheet.tsx";
import { WalletDeposit } from "#web/components/blast-ui/blocks/home/wallet/WalletDeposit.tsx";
import { useWalletReturnFocus, type WalletReturnFocus } from "#web/components/blast-ui/blocks/home/wallet/WalletDialog.tsx";
import type { WalletTab } from "#web/components/blast-ui/blocks/home/wallet/wallet-icons.tsx";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { Spinner } from "#web/components/blast-ui/kit/Spinner.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { answerInTime } from "#web/lib/answer-in-time.ts";

import { useSignInGate, useSocialViewer } from "../../SignInGate.tsx";
import type { SellAllSource } from "../portfolio/sell-all-model.ts";
import { warmSellAll } from "../portfolio/sell-all-code.ts";
import { SellAllPage } from "../portfolio/SellAllPage.tsx";
import { loadWallet, warmWallet } from "./wallet-code.ts";
import type { OpenWallet } from "./OpenWallet.tsx";
import { WalletFrame } from "./WalletFrame.tsx";
import { closeWallet, showWallet, useWallet, type WalletPlace } from "./wallet-store.ts";
import styles from "./WalletHost.module.css";

/** A download that hangs is said to have failed, or the window would wait without a way on. */
const CODE_WAIT_MS = 20_000;

/** `lazy` keeps its first answer for good, so a failure leaves a new one for the next opening: the code may be here by then. */
function lazyWallet(): LazyExoticComponent<typeof OpenWallet> {
  return lazy(() => answerInTime(loadWallet, CODE_WAIT_MS, "The wallet took too long to load.").then(
    ({ OpenWallet }) => ({ default: OpenWallet }),
    () => {
      nextWallet = lazyWallet();
      return { default: WalletUnavailable };
    },
  ));
}

let nextWallet = lazyWallet();

/** A page as tall as it will be, until its code is here. Deposit is light, so its own first frame stands in. */
function WalletWait({ tab }: Readonly<{ tab: WalletTab }>) {
  if (tab === "deposit") return <WalletDeposit address={null} onBridge={() => showWallet("bridge")} qr={null} />;
  return (
    <div className={clsx("k-spinrow", tab === "withdraw" && styles.withdraw)} role="status">
      <span className="k-sk-visual"><Spinner /></span>
      <span className="vh">Loading your wallet</span>
    </div>
  );
}

/** Only a failed or hanging download reaches this. A page that lost its code for good needs a reload. */
function WalletUnavailable({ finalFocus, place }: Readonly<{ finalFocus: WalletReturnFocus; place: WalletPlace }>) {
  // Its loading window left for this, and gave the focus to nobody.
  const giveBack = useEffectEvent(() => {
    const opener = finalFocus();
    if (opener !== true) opener.focus({ preventScroll: true });
  });
  useEffect(() => {
    closeWallet(place);
    giveBack();
    showToast("Your wallet couldn’t load", { tone: "error", action: { label: "Reload page", onClick: () => window.location.reload() }, id: "wallet-code" });
  }, [place]);
  return null;
}

const toWallet = () => showWallet("wallet");

export type WalletHostProps = Readonly<{
  frame: "desktop" | "phone";
  /** Phone: the wallet sheet's money (the portfolio's `phone` props); null while it loads. */
  portfolio?: PortfolioWalletProps | null;
  /** Phone: the coins Sell all sells (the portfolio's `sellAll`); null while they load. */
  sellAll?: SellAllSource | null;
  /** Desktop: "drawer" and "page" render just the open page's panel, for the portfolio drawer or the Portfolio page to show. */
  place?: WalletPlace;
  /** Whether the drawer is still open while its page animates out. */
  active?: boolean;
}>;

/**
 * The V2 Home wallet, opened with `openWallet`: the desktop dialog (Deposit, Withdraw, Bridge), the phone
 * wallet sheet and its flow sheets, or (`place="drawer"`) a page inside the desktop portfolio drawer. It reads the Blast wallet
 * once per open, and again every few seconds while Deposit shows its address. It sends a withdrawal on the V1 path (`runWithdraw` with the wallet's own
 * signer and the per-request receipt) and opens sign-in instead for a visitor.
 */
export function WalletHost({ frame, portfolio = null, sellAll = null, place = "sheet", active = true }: WalletHostProps) {
  const wallet = useWallet();
  // Each host shows only the wallet opened in its place.
  const opened = wallet.place === place ? wallet.view : null;
  const view = opened === "sell-all" ? null : opened;
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const run = useShellActions();
  const router = useRouter();
  const signedIn = viewer.signedIn && !viewer.sessionPending;
  const open = opened !== null && signedIn;
  const finalFocus = useWalletReturnFocus(open);

  // A visitor's wallet opener leads to sign-in.
  useEffect(() => {
    if (opened === null || viewer.signedIn || viewer.sessionPending) return;
    showWallet(null);
    if (!run("openSignIn")) router.push(gate.signInHref);
  }, [opened, viewer.signedIn, viewer.sessionPending, run, router, gate.signInHref]);

  useEffect(() => signedIn ? idleCode(warmWallet) : undefined, [signedIn]);
  const phoneOpen = frame === "phone" && open;
  useEffect(() => { if (phoneOpen) warmSellAll(); }, [phoneOpen]);

  // Mount the form and QR renderer on first use, then keep the last form for its exit animation.
  const [session, setSession] = useState(open ? 1 : 0);
  const [Wallet, setWallet] = useState(() => nextWallet);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setSession((value) => value + 1);
      setWallet(() => nextWallet);
    }
  }

  if (!signedIn || session === 0) return null;
  return <Fragment key={session}>
    {frame === "phone" && place === "sheet" && <>
      <PhoneWalletSheet onAction={(next) => showWallet(next)} onSwap={() => { closeWallet(place); run("openHomeSwap"); }} onOpenChange={(next) => { if (!next) closeWallet(place); }} open={view === "wallet"} wallet={portfolio} />
      <SellAllSheet onBack={toWallet} open={opened === "sell-all"}><SellAllPage live={opened === "sell-all"} onBack={toWallet} phone source={sellAll} /></SellAllSheet>
    </>}
    <Suspense fallback={<WalletFrame finalFocus={finalFocus} frame={frame} panel={(tab) => <WalletWait tab={tab} />} place={place} view={view} />}>
      <Wallet active={active} finalFocus={finalFocus} frame={frame} place={place} view={view} />
    </Suspense>
  </Fragment>;
}
