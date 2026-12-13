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
import type { HeaderAccountState } from "./use-header-account-state";
import { usePortfolio } from "./app-home/portfolio";
import { useQuickBuys } from "./app-home/use-home-controller";
import { usePayBalances } from "./app-home/use-home-rows";
import { useHomeHeaderWallet } from "./app-home/use-trading-portfolio";
import { useQuickBuy } from "./app-home/use-quick-buy";
import { useViewerAvatar } from "./app-home/use-viewer-avatar.ts";
import { useOnPhone } from "./app-home/use-home-board.ts";

export type ShellDesktopHeaderProps = Readonly<{
  /** Whether this device may trade; the drawer's ⚡ and Sell are off without it. */
  trading: boolean;
  /** True on Home, which lends the shell its own money (`header-extras.tsx`). */
  home: boolean;
  /** Warms the account settings read when the menu opens. */
  onAccountMenuOpen?: () => void;
  /** The sign-in page for this route; the sheet opens over it where the shell can. */
  signInHref: string;
  /** The viewer's own profile page; null before their callsign is known. */
  profileHref: string | null;
  /**
   * The session as the shell holds it, seeded from the server (`useSocialHeader`). The header reads
   * it rather than the live client session, so a signed-in reader's wallet and avatar are in the
   * first server-rendered frame instead of a skeleton that resolves a moment later -- which is what
   * the thin bar this header replaced did, and what `SocialShell.session.test.tsx` holds us to.
   */
  session: Readonly<{ accountState: HeaderAccountState; switchingWallet: boolean; signedIn: boolean }>;
}>;

/**
 * The shell's desktop header. A phone never mounts it: hiding it with CSS still ran its reads, which
 * cost a second portfolio read, a wallet identity read and a second market socket on every phone
 * page. The width is read as Home reads it (`useOnPhone`) -- null until it is known, so the server's
 * frame still draws the header and a phone drops it on its first client render. While it is unknown
 * the money is drawn at rest, reading nothing, so that frame costs nothing either.
 */
export function ShellDesktopHeader(props: ShellDesktopHeaderProps) {
  const onPhone = useOnPhone();
  if (onPhone === true) return null;
  return <DesktopHeaderChrome {...props} live={onPhone === false} />;
}

function DesktopHeaderChrome({ trading, home, onAccountMenuOpen, signInHref, profileHref, session, live }: ShellDesktopHeaderProps & Readonly<{ live: boolean }>) {
  const extras = useHeaderExtras();
  const run = useShellActions();
  const router = useRouter();
  const viewer = useSocialViewer();
  const avatar = useViewerAvatar();
  const dark = useIsDark();
  const { accountState, switchingWallet, signedIn } = session;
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
      account={signedIn ? {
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
      money={home || extras.money ? extras.money : live
        ? <ShellMoney session={session} trading={trading} />
        : <ShellMoneyResting session={session} />}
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
 * The money before the width is known: the same pill, drawn at rest. It reads no portfolio, holds no
 * quick buy and opens no price socket, so the frame a phone paints and then drops costs nothing. The
 * ⚡ Preset still works, since it only reads the stored preset.
 */
function ShellMoneyResting({ session }: Readonly<{ session: ShellDesktopHeaderProps["session"] }>) {
  const run = useShellActions();
  const [presetOpen, setPresetOpen] = useState(false);
  return <ShellHeaderMoney
    balances={null} desktop={null} loading onCashSwap={() => run("openTrade")}
    preset={{ open: presetOpen, onOpenChange: setPresetOpen }}
    signedIn={session.signedIn} walletReady={false}
  />;
}

/**
 * The money every page but Home draws: the same balance pill, drawer and ⚡ Preset, on the shell's
 * own reads. It is a component of its own so that its hooks -- a portfolio read and a quick buy --
 * never mount on Home, where Home's own are already running.
 */
function ShellMoney({ trading, session }: Readonly<{ trading: boolean; session: ShellDesktopHeaderProps["session"] }>) {
  const { money, runners } = useShellMoney(trading, session);
  return <>{money}{runners}</>;
}

/** An owner profile lends this same drawer to the header and keeps its signer mounted across tabs. */
export function useShellMoney(trading: boolean, session: ShellDesktopHeaderProps["session"], positions = false) {
  const run = useShellActions();
  const [preset] = usePresetPrefs();
  const quickBuys = useQuickBuys();
  const balances = usePayBalances();
  const { accountState, switchingWallet, signedIn } = session;
  const walletReady = accountState === "signed-in" && !switchingWallet;
  const [presetOpen, setPresetOpen] = useState(false);
  const { tap, runner } = useQuickBuy(quickBuys);
  // No board off Home, so no clock either: the clock is only read against a board row. The
  // drawer's figures stay live all the same -- it streams prices for the coins the viewer holds
  // (`usePortfolioPrices`), and a board only ever supplied prices beside those.
  const portfolio = usePortfolio({ quick: preset, quickBuys, tap, board: null, balances, trading, rowTrades: positions });
  const money = <ShellHeaderMoney
      balances={walletReady ? balances : null}
      desktop={portfolio.desktop}
      loading={portfolio.state.status === "loading"}
      onCashSwap={() => run("openTrade")}
      preset={{ open: presetOpen, onOpenChange: setPresetOpen }}
      signedIn={signedIn}
      walletReady={walletReady}
    />;
  return { portfolio, money, runners: <>{portfolio.runner}{runner}</> };
}
