"use client";

import { RouteLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { HelmetMark } from "#web/components/blast-ui/Icons.tsx";
import { HOME_PATH } from "#web/components/blast-ui/nav.ts";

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

import { useWarmProfile } from "./use-warm-profile";
import { useRouter } from "next/navigation";
import { useKitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { HomeDock } from "./HomeDock.tsx";

import { DesktopHeader, type DesktopHeaderProps } from "#web/components/blast-ui/blocks/home/desktop/DesktopHeader.tsx";
import { useKeptBlastMode } from "#web/components/blast-ui/blocks/home/desktop/blast-mode-switch.ts";
import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { publicErrorMessage } from "#web/lib/errors.ts";

import { shellAccountMenu } from "./shell-account-menu.tsx";
import { ShellHeaderMoney } from "./shell-header-money.tsx";
import { useSocialViewer } from "./SignInGate";
import type { HeaderAccountState } from "./use-header-account-state";
import { useDesktopPrefs } from "./app-home/desktop/desktop-prefs.ts";
import { useShellKey } from "./app-home/desktop/use-shell-key.ts";
import { usePortfolio } from "./app-home/portfolio";
import { useQuickBuys, useQuickPreset } from "./app-home/use-home-controller";
import { usePayBalances } from "./app-home/use-home-rows";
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
  accountFailure?: DesktopHeaderProps["accountFailure"];
  /** The sign-in page for this route; the sheet opens over it where the shell can. */
  signInHref: string;
  /** The viewer's own profile page; null before their callsign is known. */
  profileHref: string | null;
  /** The verified account can precede its wallet and trading balances. */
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
  useKeptBlastMode(props.session.accountState === "guest");
  if (onPhone === true) return null;
  return <DesktopHeaderChrome {...props} live={onPhone === false} />;
}

function DesktopHeaderChrome({ trading, home, accountFailure, onAccountMenuOpen, signInHref, profileHref, session, live }: ShellDesktopHeaderProps & Readonly<{ live: boolean }>) {
  const extras = useHeaderExtras();
  const run = useShellActions();
  const router = useRouter();
  const viewer = useSocialViewer();
  const warmProfile = useWarmProfile();
  const avatar = useViewerAvatar();
  const { accountState, switchingWallet, signedIn } = session;

  const logOut = () => {
    void viewer.signOut?.().catch((error: unknown) => {
      const message = publicErrorMessage(error, "Sign-out did not finish. Try again.", "sign_out_failed");
      showToast(message, { tone: "error" });
    });
  };

  const header: DesktopHeaderProps = {
    account: signedIn ? {
      viewer: avatar.viewer, avatar: avatar.src, avatarCard: avatar.card, menu: shellAccountMenu(profileHref), profileHref,
      onMenuOpenChange: (open) => {
        if (open) {
          if (profileHref) warmProfile();
          onAccountMenuOpen?.();
        }
      },
      onQuickBuySettings: () => run("openQuickBuy"),
      onLogOut: logOut,
    } : null,
    accountState: viewer.signingOut ? "loading" : accountState,
    accountFailure, buy: extras.buy, hint: extras.hint, names: extras.names,
    lead: <><Link aria-label="Blast home" href={HOME_PATH}><HelmetMark /></Link>{extras.lead}</>,
    onSignIn: () => { if (!run("openSignIn")) router.push(signInHref); },
    switchingWallet,
  };
  if (home) return <DesktopHeader {...header} money={extras.money} />;
  const ready = header.accountState === "signed-in" && !switchingWallet && !accountFailure;
  if (live && ready && !extras.money) return <ShellMoney header={header} trading={trading} />;
  return <>
    <DesktopHeader {...header} money={extras.money} />
    {ready && extras.dock ? extras.dock : <HomeDock guest={accountState === "guest" || accountState === "guest-pending"} loading={!accountFailure} />}
  </>;
}

/** Reuse the header's wallet and preset for the dock. Home and Profile already own this read. */
function ShellMoney({ header, trading }: Readonly<{ header: DesktopHeaderProps; trading: boolean }>) {
  const { money, dock, runners } = useShellMoney(trading);
  return <><DesktopHeader {...header} money={money} />{dock}{runners}</>;
}

/** An owner profile lends this same drawer to the header and keeps its signer mounted across tabs. */
export function useShellMoney(trading: boolean, positions = false) {
  const quick = useQuickPreset();
  const quickBuys = useQuickBuys();
  const balances = usePayBalances();
  const presetTrigger = useKitPopoverTrigger();
  const { tap, runner } = useQuickBuy(quickBuys, "shell");
  // No board off Home, so no clock either: the clock is only read against a board row. The
  // drawer's figures stay live all the same -- it streams prices for the coins the viewer holds
  // (`usePortfolioPrices`), and a board only ever supplied prices beside those.
  const portfolio = usePortfolio({ quick, quickBuys, tap, board: null, balances, trading, rowTrades: positions });
  const { portfolio: portfolioKey } = useDesktopPrefs().keys.actions;
  const onPortfolio = portfolio.state.status !== "loading" && portfolio.desktop ? portfolio.toggle : undefined;
  useShellKey("portfolio", onPortfolio ?? null);
  const money = <ShellHeaderMoney
    balances={balances}
    keys={{ portfolio: portfolioKey }}
    portfolio={portfolio}
    presetTrigger={presetTrigger}
  />;
  const dock = <HomeDock guest={false} ready loading={portfolio.balancesLoading} balances={balances} suiPrice={portfolio.suiPrice}
    onPortfolio={onPortfolio} portfolioKey={portfolioKey}
    presetTrigger={presetTrigger} />;
  return { portfolio, money, dock, runners: runner };
}
