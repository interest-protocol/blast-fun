"use client";

import { LAUNCH_PATH, NOTIFICATIONS_PATH, isHomePath, profileCallsignOf, profilePath } from "#web/components/blast-ui/nav.ts";
import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import dynamic from "next/dynamic";
import { warmCoinPage } from "./bonding/coin-frame-code.ts";
import { OpeningCoinPage } from "./bonding/coin-opening.tsx";
import { readPressedCoin } from "./bonding/pressed-coin-read.ts";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { useFirstCoinTap } from "./app-home/use-first-coin-tap";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { opensMarket } from "#web/components/blast-ui/opening-coin.ts";
import { RouteFeedback } from "#web/components/blast-ui/RouteFeedback.tsx";
import { useWarmProfile } from "./use-warm-profile";
import { AppShell } from "#web/components/blast-ui/AppShell.tsx";
import { HeaderExtrasProvider } from "#web/components/blast-ui/header-extras.tsx";
import { PRESET_DEFAULT_PREFS, type PresetPrefs } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";
import { HeaderProfilePreview, ViewerCallsignPreview } from "#web/components/blast-ui/header-profile-preview.ts";
import { useListTraversal } from "#web/components/blast-ui/list-restoration.ts";
import { ToastProvider, type AfterBuyProps } from "#web/components/blast-ui/Toasts.tsx";
import { shellViewerOf, type ShellViewer } from "#web/components/blast-ui/shell-viewer.ts";
import { CurveTradeSetupContext } from "#web/components/launchpad/trade/curve-trade-context.ts";
import type { CurveTradeSetup } from "#web/components/launchpad/trade/server-availability.ts";
import { SoundChoice } from "#web/components/blast-feel/feel-sound-pref.ts";
import { SignInSheet } from "#web/components/sign-in/SignIn.tsx";
import { useHotkey } from "./app-home/desktop/desktop-prefs.ts";
import { ShellSwap } from "./app-home/swap/ShellSwap.tsx";
import { DesktopHealth } from "#web/components/blast-ui/service-notices.ts";
import { ServiceNotices, useServiceHealth } from "#web/components/blast-ui/ServiceStatus.tsx";
import { useHeaderExtras } from "#web/components/blast-ui/header-extras.tsx";
import { usePhoneLayout, useRememberedAmounts } from "#web/components/blast-ui/use-shell-prefs.ts";
import { shellHeaderSession } from "./use-header-account-state.ts";
import { ShellPhone } from "./ShellPhone";
import { PageWallet } from "./app-home/wallet";
import { ShellDesktopHeader } from "./ShellDesktopHeader.tsx";

import { AccountAvatar } from "./AccountAvatar";
import type { RenderAvatar } from "#web/components/blast-ui/shell-avatar-renderer.ts";
import { useClaimHost } from "./claim/ClaimHost";
import { useCommitHost } from "./commit/CommitHost";
import { useTradeHost } from "./trade/TradeHost";
import { FeedOverlaysProvider } from "./feed-ui/shell-bridge";
import { CelebrationHost } from "./celebration/CelebrationHost";
import { LiveQueries } from "./LiveQueries";
import { TapeNames } from "./buy-alerts/TapeNames";
import { ShellPortfolioProvider } from "./shell-portfolio-context";
import { viewerStoreKey } from "./sign-in-gate";
import { LinkWalletSheet } from "./settings/LinkWalletSheet";
import { useWalletLink } from "./settings/use-wallet-link";
import { WalletUnlinkHost } from "./settings/WalletUnlinkHost";
import { useSoundSwitch } from "./settings/use-sound-switch";
import { useAccountSettingsSync, WarmAccountSettingsContext } from "./settings/use-account-settings-sync";
import { useSocialViewer } from "./SignInGate";
import { useSocialAccount } from "./use-social-account";
import { useAccountSwitchPending, useHeaderAccountState } from "./use-header-account-state";
import { useHeaderSession, usePendingCallsign, usePendingHeaderAvatar, type HeaderProfileSeed, type HeaderSession } from "./use-header-session";
import { BalancesProvider, useBalances } from "./coins/balances";
import { HeldBalanceProvider } from "#web/components/launchpad/trade/held-balance.tsx";
import { CoinsOverlay } from "./coins/CoinsOverlay";
import { UnreadNotificationsProvider, useUnreadNotificationsState } from "./notifications/use-unread-notifications";
import { useNotificationArrivals } from "./notifications/use-notification-arrivals";
import { SearchSheet } from "./search/SearchSheet";
import { AfterBuy } from "./theses/AfterBuy.tsx";
import { ThesisWindow } from "./theses/ThesisWindow.tsx";
import { WatchlistProvider } from "./watchlist/Watchlist";
import { useRefreshPortfolio } from "./use-shell-portfolio";

const renderAccountAvatar: RenderAvatar = (props) => <AccountAvatar {...props} />;
const renderAfterBuy = (props: AfterBuyProps) => <AfterBuy {...props} />;

/**
 * The frame of every social page (`src/app/(app)/layout.tsx`) and, while
 * the social feed is on, of `/settings` and `/sign-in`: the canonical UI's
 * app shell (`AppShell`, FEATURE-MAP §1) fed by the social session. Visitors
 * read every page; the rail and top bar offer "Sign in", which opens the
 * sign-in sheet over the page (`/sign-in?next=<this page>` is the link
 * underneath). The shell's overlays hold that sheet. A
 * signed-in viewer gets Portfolio's figures (their total and today's move, T-019 and R3-20; OA-41), the
 * account avatar and its menu (profile, Settings, appearance, log out). Search (§12) is one more
 * overlay, and the watchlist (UI-12) is shared by every star and card below.
 * The commit and sale dialogs (§4, §11) are one more overlay, handed to every
 * post below through `FeedOverlaysProvider`, so "Blast" and "View presale"
 * open a dialog instead of navigating. `presaleDeployed` is the layout's
 * server-side `PRESALE_DEPLOYMENT_MANIFEST` read: while it is false the dialog
 * still opens and quotes, and blasting is off with a published reason, exactly
 * as Create's publishing is. The claim transaction (R3-63) rides along on the
 * same provider and the same gate: no mainnet deployment, no claim button.
 * `rail` fills the right column on pages with a side panel. `banner` sits above the page.
 */
type SocialShellProps = Readonly<{ banner?: ReactNode; curveTrade?: CurveTradeSetup | null; initialPreset?: PresetPrefs; initialSession?: HeaderSession | null; initialProfile?: HeaderProfileSeed | null; rail?: ReactNode; presaleDeployed?: boolean; trading?: boolean; children: ReactNode }>;

const CreatorCapAlerts = dynamic(() => import("./notifications/creator-cap-notices").then(module => module.CreatorCapAlerts), { ssr: false });
const VestingAlerts = dynamic(() => import("#web/components/vesting/use-unlocks.ts").then(module => module.VestingAlerts), { ssr: false });

export function SocialShell({ curveTrade = null, initialPreset = PRESET_DEFAULT_PREFS, ...props }: SocialShellProps) {
  // Above `SocialShellContent`, so every hook it runs -- the header's included -- is inside the provider.
  return <ToastProvider renderAfterBuy={renderAfterBuy}><CurveTradeSetupContext value={curveTrade}><PresetPrefsProvider initial={initialPreset}><SocialShellContent {...props} /></PresetPrefsProvider></CurveTradeSetupContext></ToastProvider>;
}

export function SocialRouteFeedback({ children }: Readonly<{ children: ReactNode }>) {
  const warmProfile = useWarmProfile();
  const client = useAppQueryClient();
  useFirstCoinTap();
  return <RouteFeedback onCoinIntent={warmCoinPage} onBegin={(pathname, coin) => {
    const market = opensMarket(pathname, coin);
    if (market) readPressedCoin(client, pathname, coin);
    if (market || pathname.startsWith("/coin/")) warmCoinPage();
    else warmProfile(pathname);
  }}>{children}</RouteFeedback>;
}

function isLaunchOrProfile(pathname: string | null) {
  return pathname === LAUNCH_PATH || (pathname !== null && profileCallsignOf(pathname) !== null);
}

function useSocialHeader({
  pathname, initialSession, initialProfile, viewer, shellViewer, status, sessionIdentity, message, refreshAccount,
}: Readonly<{
  pathname: string | null;
  initialSession: HeaderSession | null;
  initialProfile: HeaderProfileSeed | null;
  viewer: ReturnType<typeof useSocialViewer>;
  shellViewer: HeaderSession["viewer"];
  status: ReturnType<typeof useSocialAccount>["status"];
  refreshAccount: () => void;
  message?: string;
  sessionIdentity: ReturnType<typeof useSocialAccount>["sessionIdentity"];
}>) {
  const state = useHeaderAccountState();
  useRememberedAmounts(state);
  const switchingWallet = useAccountSwitchPending();
  const headerSession = useHeaderSession(isLaunchOrProfile(pathname) ? null : initialSession, {
    signedIn: viewer.signedIn,
    viewer: shellViewer,
    viewerLoading: status === "loading",
    viewerError: status === "error",
  });
  const initialAvatar = usePendingHeaderAvatar(initialProfile, {
    loading: status === "loading",
    signingOut: viewer.signingOut,
    sessionIdentity,
  });
  // Home can paint the verified photo from the server. Keep the menu inert until
  // the browser resolves its account, so it never opens without a Profile link.
  const desktopSeed = isHomePath(pathname) && headerSession.signedIn && status === "loading"
    ? { ...headerSession, viewerLoading: true }
    : headerSession;
  const desktopSession = shellHeaderSession(desktopSeed, { state, switchingWallet });
  return {
    headerSession,
    desktopSession,
    accountFailure: headerSession.viewerError && !desktopSession.switchingWallet ? { message, retry: refreshAccount } : undefined,
    previewAvatar: viewer.signingOut ? null : shellViewer?.avatarUrl ?? initialAvatar,
  };
}

function CreatorAlerts({ viewer, enabled }: Readonly<{ viewer: ShellViewer | null; enabled: boolean }>) {
  if (!enabled || !viewer?.callsign || !viewer.accountId) return null;
  return <CreatorCapAlerts accountId={viewer.accountId} callsign={viewer.callsign} />;
}

const BoardSettings = dynamic(() => import("./app-home/BoardSettings.tsx"), { ssr: false });

function useBoardPanel(home: boolean) {
  const [boardPanel, setBoardPanel] = useState<"hotkeys" | "display" | null>(null);
  const swapKey = useHotkey("swap");
  const tradeKey = useHotkey("trade");
  const settings = useMemo(() => home ? undefined : {
    onDisplay: () => setBoardPanel("display"),
    onHotkeys: () => setBoardPanel("hotkeys"),
    swapKey,
    tradeKey,
  }, [home, swapKey, tradeKey]);
  // Closed once another page has made room for Home, never while Home is drawn: if that drawing is given up, React takes
  // the window's own close for no change (as in RouteFeedback).
  useEffect(() => home ? undefined : () => setBoardPanel(null), [home]);
  return { settings, panel: home ? null : boardPanel, closePanel: () => setBoardPanel(null) };
}

function useShellViewer() {
  const viewer = useSocialViewer();
  const { account, status, sessionIdentity, message, refresh: refreshAccount } = useSocialAccount();
  const shellViewer = viewer.signedIn && account ? shellViewerOf(account) : null;
  const accountId = shellViewer?.accountId ?? null;
  const watchlistViewerKey = viewerStoreKey(viewer.signedIn, accountId ?? viewer.callsign, viewer.sessionIdentity);
  return { viewer, shellViewer, accountId, watchlistViewerKey, status, sessionIdentity, message, refreshAccount };
}

function SocialShellContent({
  banner,
  initialSession = null,
  initialProfile = null,
  rail,
  presaleDeployed = false,
  trading = false,
  children,
}: SocialShellProps) {
  const pathname = usePublicPathname();
  const home = isHomePath(pathname);
  useListTraversal(isHomePath);
  useEffect(() => isHomePath(pathname) ? idleCode(warmCoinPage) : undefined, [pathname]);
  const { viewer, shellViewer, accountId, watchlistViewerKey, status, sessionIdentity, message, refreshAccount } = useShellViewer();
  const { desktopSession, accountFailure, headerSession, previewAvatar } = useSocialHeader({
    pathname, initialSession, initialProfile, viewer, shellViewer, status, sessionIdentity, message, refreshAccount,
  });
  const servedCallsign = usePendingCallsign(initialSession, viewer.sessionPending === true && !viewer.signingOut);
  const warmSettings = useAccountSettingsSync(accountId, viewer.getAccessToken);
  const setSound = useSoundSwitch();
  const refreshPortfolio = useRefreshPortfolio();
  const shared = useMemo(() => ({ refresh: refreshPortfolio }), [refreshPortfolio]);
  const unread = useUnreadNotificationsState({ accountId, getAccessToken: viewer.getAccessToken });
  const subscribeNotificationArrivals = useNotificationArrivals(accountId, viewer.getAccessToken, unread.set);
  // UI-14: a deposit landing or a withdrawal going out makes every balance read again ("balances move").
  const balances = useBalances(refreshPortfolio);
  // The balances go in: this hook runs above the BalancesProvider it would otherwise read.
  const commit = useCommitHost({ presaleDeployed, balances });
  // R3-63: the claim transaction, beside the commit and gated the same way.
  const claim = useClaimHost({ presaleDeployed });
  // R3-55: the one trade path (quote and swap) every trading surface runs. Not gated on the presale
  // deployment: the route builds, and the wallet pays when Blast cannot sponsor.
  const trade = useTradeHost({ balances });
  const { settings, panel, closePanel } = useBoardPanel(home);
  const overlays = useMemo(
    () => ({ ...commit.overlays, claimPath: claim.claimPath, tradeKit: trade.tradeKit, trading }),
    [claim.claimPath, commit.overlays, trade.tradeKit, trading],
  );
  return (
    <BalancesProvider value={balances}>
    <ShellPortfolioProvider value={shared}>
    <UnreadNotificationsProvider value={unread}>
    {accountId ? <VestingAlerts /> : null}
    <WatchlistProvider getAccessToken={viewer.getAccessToken} signedIn={viewer.signedIn && viewer.callsign !== null} viewerKey={watchlistViewerKey}>
    <FeedOverlaysProvider value={overlays}>
    <CreatorAlerts viewer={shellViewer} enabled={Boolean(claim.claimPath)} />
    <HeldBalanceProvider>
    <HeaderProfilePreview value={previewAvatar}>
    <HeaderExtrasProvider settings={settings}>
    <ServiceNotices>
    <DesktopHealthProvider>
    <SoundChoice value={setSound}>
    <AppShell
      phoneChrome={<ShellPhone trading={trading} />}
      desktopHeader={
        <ShellDesktopHeader
          home={home}
          session={desktopSession}
          accountFailure={accountFailure}
          onAccountMenuOpen={warmSettings}
          profileHref={shellViewer?.callsign ? profilePath(shellViewer.callsign) : null}
          trading={trading}
        />
      }
      homeHeader={home}
      renderAvatar={renderAccountAvatar}
      aside={home ? null : rail}
      banner={banner}
      cover={<OpeningCoinPage />}
      overlays={
        <>
          <SignInSheet />
          <WalletLinkHost key={`link-${watchlistViewerKey}`} />
          <WalletUnlinkHost key={watchlistViewerKey} />
          <SearchSheet trading={trading} />
          {panel && <BoardSettings panel={panel} close={closePanel}
            walletReady={desktopSession.accountState === "signed-in" && !desktopSession.switchingWallet} />}
          <ShellSwap home={home} key={home ? "home-swap" : "page-swap"} />
          <CoinsOverlay />
          <PageWallet home={home} />
          <CelebrationHost />
          <ThesisWindow />
          <LiveQueries />
          <TapeNames account={shellViewer && viewer.getAccessToken ? { accountId: shellViewer.accountId, getAccessToken: viewer.getAccessToken } : null} />
          {commit.node}
          {claim.node}
          {trade.node}
        </>
      }
      notificationsHref={NOTIFICATIONS_PATH}
      unreadCount={unread.count}
      subscribeNotificationArrivals={subscribeNotificationArrivals}
      signedIn={headerSession.signedIn}
      viewer={headerSession.viewer}
      viewerLoading={headerSession.viewerLoading}
    >
      <ViewerCallsignPreview value={servedCallsign}>
        <WarmAccountSettingsContext value={warmSettings}>{children}</WarmAccountSettingsContext>
      </ViewerCallsignPreview>
    </AppShell>
    </SoundChoice>
    </DesktopHealthProvider>
    </ServiceNotices>
    </HeaderExtrasProvider>
    </HeaderProfilePreview>
    </HeldBalanceProvider>
    </FeedOverlaysProvider>
    </WatchlistProvider>
    </UnreadNotificationsProvider>
    </ShellPortfolioProvider>
    </BalancesProvider>
  );
}

function WalletLinkHost() {
  const link = useWalletLink();
  if (!link) return null;
  const { session, ...props } = link;
  return <LinkWalletSheet key={session} {...props} />;
}

/** The rail combines the service check with Home data freshness. Phone chrome owns its own subscription. */
function DesktopHealthProvider({ children }: { children: React.ReactNode }) {
  const { prices } = useHeaderExtras();
  const phone = usePhoneLayout();
  const health = useServiceHealth(prices, !phone);
  return <DesktopHealth value={phone ? null : health}>{children}</DesktopHealth>;
}
