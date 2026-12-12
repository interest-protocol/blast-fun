"use client";

/*
 * The one desktop header, on every page inside `(app)`.
 *
 * It was Home's: `DesktopHome` rendered `DesktopHeader` itself, so Home had the money pill, the
 * ⚡ Preset, the address pill and the account menu, and every other page got the shell's old thin
 * top bar -- a helmet, a speaker, a money pill and an avatar, and nothing else (Jose, 2026-12-12:
 * "old header, old coin page"). The header is the shell's now, and Home renders none of its own.
 *
 * Three things stay Home's, because only Home has them, and Home lends them upward
 * (`header-extras.tsx`): the live buy pill, whose trade socket no other page opens; the hotkey
 * letters its board teaches; and its own money, whose drawer rides the board's prices and whose
 * cash rows open Home's swap. Every other page draws the same money from the shell's own reads.
 */

import { useRouter } from "next/navigation";
import { useState } from "react";

import { DesktopHeader } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { FeedbackSheet } from "#web/components/blast-ui/FeedbackSheet.tsx";
import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { DiagnosticText } from "#web/components/blast-ui/DiagnosticText.tsx";
import { kitToast } from "#web/components/blast-ui/kit/kit-toast.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { usePresetPrefs } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { useIsDark } from "#web/components/blast-ui/use-shell-prefs.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";

import { HomeWalletSwitcher } from "./AccountSwitchItems";
import { shellAccountMenu } from "./shell-account-menu.tsx";
import { ShellHeaderMoney } from "./shell-header-money.tsx";
import { useSocialViewer } from "./SignInGate";
import { useAccountSwitchPending, useHeaderAccountState } from "./use-header-account-state";
import { usePortfolio } from "./app-home/portfolio";
import { useQuickBuys } from "./app-home/use-home-controller";
import { usePayBalances } from "./app-home/use-home-rows";
import { useHomeHeaderWallet } from "./app-home/use-trading-portfolio";
import { useQuickBuy } from "./app-home/use-quick-buy";
import { useViewerAvatar } from "./app-home/use-viewer-avatar.ts";

export type ShellDesktopHeaderProps = Readonly<{
  /** Whether this device may trade; the drawer's ⚡ and Sell are off without it. */
  trading: boolean;
  /** The display clock's start, as the layout read it. */
  nowMs: number;
  /** True on Home, which lends the shell its own money (`header-extras.tsx`). */
  home: boolean;
  /** Warms the account settings read when the menu opens. */
  onAccountMenuOpen?: () => void;
  /** The sign-in page for this route; the sheet opens over it where the shell can. */
  signInHref: string;
  /** The viewer's own profile page; null before their callsign is known. */
  profileHref: string | null;
}>;

export function ShellDesktopHeader({ trading, nowMs, home, onAccountMenuOpen, signInHref, profileHref }: ShellDesktopHeaderProps) {
  const extras = useHeaderExtras();
  const run = useShellActions();
  const router = useRouter();
  const viewer = useSocialViewer();
  const avatar = useViewerAvatar();
  const dark = useIsDark();
  const { pending: walletPending } = useHomeHeaderWallet();
  const accountState = useHeaderAccountState(walletPending);
  const switchingWallet = useAccountSwitchPending();
  const [menuOpen, setMenuOpen] = useState(false);
  const [feedback, setFeedback] = useState(false);

  const logOut = () => {
    setMenuOpen(false);
    void viewer.signOut?.().catch((error: unknown) => {
      const message = publicErrorMessage(error, "Sign-out did not finish. Try again.", "sign_out_failed");
      kitToast({ tone: "err", text: <DiagnosticText message={message} />, wrapText: true });
    });
  };

  const { preferences, account } = shellAccountMenu({
    dark, profileHref, onFeedback: () => setFeedback(true), hotkeys: extras.onHotkeys,
  });

  return <>
    <DesktopHeader
      account={viewer.signedIn ? {
        avatar: avatar.src, avatarCard: avatar.card, menu: account, menuOpen,
        onMenuOpenChange: (open) => {
          setMenuOpen(open);
          if (open) onAccountMenuOpen?.();
        },
        onLogOut: logOut,
      } : null}
      accountState={accountState}
      buy={extras.buy}
      guestMenu={preferences}
      lead={extras.lead}
      money={home ? extras.money : <ShellMoney nowMs={nowMs} trading={trading} />}
      names={extras.names}
      onSignIn={() => { if (!run("openSignIn")) router.push(signInHref); }}
      switchingWallet={switchingWallet}
      walletSwitcher={<ShellWalletSwitcher />}
    />
    <FeedbackSheet onClose={() => setFeedback(false)} open={feedback} />
  </>;
}

function ShellWalletSwitcher() {
  const { wallet } = useHomeHeaderWallet();
  return <HomeWalletSwitcher activeWallet={wallet} />;
}

/**
 * The money every page but Home draws: the same balance pill, drawer and ⚡ Preset, on the shell's
 * own reads. It is a component of its own so that its hooks -- a portfolio read and a quick buy --
 * never mount on Home, where Home's own are already running.
 */
function ShellMoney({ trading, nowMs }: Readonly<{ trading: boolean; nowMs: number }>) {
  const viewer = useSocialViewer();
  const run = useShellActions();
  const [preset] = usePresetPrefs();
  const quickBuys = useQuickBuys();
  const balances = usePayBalances();
  const { pending: walletPending } = useHomeHeaderWallet();
  const accountState = useHeaderAccountState(walletPending);
  const switchingWallet = useAccountSwitchPending();
  const walletReady = accountState === "signed-in" && !switchingWallet;
  const [presetOpen, setPresetOpen] = useState(false);
  const { tap, runner } = useQuickBuy(quickBuys);
  // No board off Home. The drawer's figures stay live either way: it streams prices for the coins
  // the viewer holds (`usePortfolioPrices`), and a board only ever supplied prices beside those.
  const portfolio = usePortfolio({ quick: preset, quickBuys, tap, board: null, balances, trading, nowMs });
  return <>
    <ShellHeaderMoney
      balances={walletReady ? balances : null}
      desktop={portfolio.desktop}
      loading={portfolio.state.status === "loading"}
      onCashSwap={() => run("openTrade")}
      preset={{ open: presetOpen, onOpenChange: setPresetOpen }}
      signedIn={viewer.signedIn && !viewer.sessionPending}
      walletReady={walletReady}
    />
    {portfolio.runner}
    {runner}
  </>;
}
