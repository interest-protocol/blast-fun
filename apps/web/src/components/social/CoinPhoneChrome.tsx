"use client";

import { useState } from "react";
import { PhoneHeader } from "#web/components/blast-ui/blocks/home/phone/PhoneHeader.tsx";
import { PhoneProfileMenu } from "#web/components/blast-ui/blocks/home/phone/PhoneProfileMenu.tsx";
import { PhoneTabBar } from "#web/components/blast-ui/blocks/home/phone/PhoneTabBar.tsx";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { HOME_PATH, LAUNCH_PATH, NOTIFICATIONS_PATH, profilePath } from "#web/components/blast-ui/nav.ts";
import { ServiceStatus } from "#web/components/blast-ui/ServiceStatus.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { HomeWalletSwitcher } from "./AccountSwitchItems";
import { phoneWallet } from "./app-home/phone-home-model";
import { useOnPhone } from "./app-home/use-home-board";
import { useViewerAvatar } from "./app-home/use-viewer-avatar";
import { openWallet, useWalletSheetOpen, WalletHost } from "./app-home/wallet";
import { useUnreadNotifications } from "./notifications/use-unread-notifications";
import { useSoundSwitch } from "./settings/use-sound-switch";
import { useShellMoney } from "./ShellDesktopHeader";
import { useOpenSignIn, useSignInGate, useSocialViewer } from "./SignInGate";
import { useAccountSwitchPending, useHeaderAccountState } from "./use-header-account-state";
import { useWarmProfile } from "./use-warm-profile";
import styles from "./CoinPhoneChrome.module.css";

export function CoinPhoneChrome({ trading }: Readonly<{ trading: boolean }>) {
  return useOnPhone() ? <PhoneFrame trading={trading} /> : null;
}

function PhoneFrame({ trading }: Readonly<{ trading: boolean }>) {
  const { portfolio, runners } = useShellMoney(trading);
  const viewer = useSocialViewer();
  const accountState = useHeaderAccountState(viewer.signedIn && portfolio.state.status === "loading");
  const switching = useAccountSwitchPending();
  const signIn = useOpenSignIn();
  const gate = useSignInGate();
  const avatar = useViewerAvatar();
  const warmProfile = useWarmProfile();
  const { amountsHidden } = useShellPrefs();
  const run = useShellActions();
  const sound = useSoundSwitch();
  const unread = useUnreadNotifications().count > 0;
  const walletOpen = useWalletSheetOpen();
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  return <>
    <div data-coin-phone="" data-kit="" className={styles.frame}>
      <KitDefs />
      <PhoneHeader homeHref={HOME_PATH} status={<ServiceStatus corner />}
        accountState={accountState} switchingWallet={switching} onSignIn={signIn}
        wallet={accountState === "signed-in" ? phoneWallet(portfolio.state, amountsHidden) : null}
        walletSwitcher={<HomeWalletSwitcher activeWallet={portfolio.activeWallet} />}
        walletOpen={walletOpen} onWallet={() => { if (!switching) openWallet(); }} />
      <div className={styles.nav} ref={setContainer}>
        <PhoneTabBar current={null} homeHref={HOME_PATH} launchHref={LAUNCH_PATH} searchHref={HOME_PATH}
          onSearch={() => run("openSearch")} onSwap={() => run("openTrade")}
          profile={<PhoneProfileMenu container={container} notificationsHref={NOTIFICATIONS_PATH} unread={unread}
            onOpenChange={open => { if (open) warmProfile(); }} onSoundToggle={sound}
            onSignIn={accountState === "guest" ? signIn : undefined}
            pending={accountState === "loading" || accountState === "guest-pending"} switchingWallet={switching}
            avatar={avatar.src} avatarCard={avatar.card}
            profileHref={viewer.callsign ? profilePath(viewer.callsign) : gate.signInHref} />} />
      </div>
    </div>
    <WalletHost frame="phone" portfolio={portfolio.phone} />
    {runners}
  </>;
}
